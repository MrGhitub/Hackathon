import { Injectable } from '@nestjs/common';
import { RiskResult } from '@mokengeli/shared';
import { EventsService } from '../events/events.service';
import { RuntimeConfigService } from '../events/runtime-config.service';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';

@Injectable()
export class AlertsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly config: RuntimeConfigService,
    private readonly rules: RulesService,
  ) {}

  async get(alertId: string) {
    return this.prisma.alert.findUniqueOrThrow({ where: { id: alertId } });
  }

  async raise(
    entityType: 'TRANSACTION' | 'CLUSTER' | 'AGENT',
    entityId: string,
    risk: RiskResult,
    clusterIds: string[] = [],
  ) {
    this.config.markDetection();

    const alert = await this.prisma.alert.create({
      data: {
        entityType,
        entityId,
        clusterIds: JSON.stringify(clusterIds),
        score: risk.score,
        reasons: JSON.stringify(risk.reasons),
        status: 'OPEN',
      },
    });

    if (clusterIds.length >= 2) {
      await this.events.emit({
        type: 'CLUSTER_DETECTED',
        actor: 'SYSTEM',
        summary: `Groupe lié détecté : ${clusterIds.length} comptes`,
        payload: { alertId: alert.id, clusterIds },
      });
    }

    await this.events.emit({
      type: 'ALERT_RAISED',
      actor: 'SYSTEM',
      summary: `Alerte ${entityType} (score ${risk.score}/100)`,
      payload: {
        alertId: alert.id,
        entityType,
        entityId,
        clusterIds,
        score: risk.score,
        reasons: risk.reasons,
      },
    });

    return alert;
  }

  async setExplanation(alertId: string, explanation: string) {
    return this.prisma.alert.update({
      where: { id: alertId },
      data: { explanation },
    });
  }

  async createPendingAction(params: {
    alertId: string;
    name: 'freeze_cluster' | 'suspend_agent_float' | 'activate_rule';
    args: Record<string, any>;
    rationale: string;
  }) {
    // Avoid creating duplicate pending actions of the same type for the same target
    const existing = await this.prisma.pendingAction.findMany({
      where: { name: params.name, status: 'PENDING' },
    });
    const serializedArgs = JSON.stringify(params.args);
    const dup = existing.find((a) => {
      try {
        const parsed = JSON.parse(a.args);
        if (params.name === 'suspend_agent_float') return parsed.code === params.args.code;
        if (params.name === 'freeze_cluster') {
          const prevIds = [...(parsed.customerIds ?? [])].sort().join(',');
          const nextIds = [...(params.args.customerIds ?? [])].sort().join(',');
          return prevIds === nextIds;
        }
        return a.args === serializedArgs;
      } catch {
        return a.args === serializedArgs;
      }
    });
    if (dup) return dup;

    const action = await this.prisma.pendingAction.create({
      data: {
        alertId: params.alertId,
        name: params.name,
        args: serializedArgs,
        rationale: params.rationale,
        status: 'PENDING',
      },
    });

    await this.events.emit({
      type: 'ACTION_PENDING_APPROVAL',
      actor: 'BLUE',
      summary: `Action en attente de validation : ${params.name}`,
      payload: {
        actionId: action.id,
        alertId: params.alertId,
        name: params.name,
        args: params.args,
        rationale: params.rationale,
      },
    });

    return action;
  }

  async list() {
    const [alerts, actions] = await Promise.all([
      this.prisma.alert.findMany({ orderBy: { createdAt: 'desc' } }),
      this.prisma.pendingAction.findMany({ orderBy: { createdAt: 'asc' } }),
    ]);

    const actionsByAlert = new Map<string, any[]>();
    for (const a of actions) {
      const list = actionsByAlert.get(a.alertId) ?? [];
      list.push({ ...a, args: JSON.parse(a.args) });
      actionsByAlert.set(a.alertId, list);
    }

    return alerts.map((al) => ({
      ...al,
      clusterIds: JSON.parse(al.clusterIds || '[]'),
      reasons: JSON.parse(al.reasons || '[]'),
      pendingActions: actionsByAlert.get(al.id) ?? [],
    }));
  }

  async approve(alertId: string, actionId?: string) {
    const actions = await this.prisma.pendingAction.findMany({
      where: {
        alertId,
        status: 'PENDING',
        ...(actionId ? { id: actionId } : {}),
      },
    });

    const results = [];
    for (const action of actions) {
      const args = JSON.parse(action.args);
      await this.executeAction(action.name, args);
      const updated = await this.prisma.pendingAction.update({
        where: { id: action.id },
        data: { status: 'APPROVED' },
      });
      await this.events.emit({
        type: 'ACTION_APPROVED',
        actor: 'HUMAN',
        summary: `Action validée : ${action.name}`,
        payload: { actionId: action.id, alertId, name: action.name, args },
      });
      results.push(updated);
    }

    const remaining = await this.prisma.pendingAction.count({
      where: { alertId, status: 'PENDING' },
    });
    if (remaining === 0) {
      await this.prisma.alert.update({ where: { id: alertId }, data: { status: 'RESOLVED' } });
    }

    return { alertId, approved: results.length };
  }

  async reject(alertId: string, actionId?: string) {
    const actions = await this.prisma.pendingAction.findMany({
      where: {
        alertId,
        status: 'PENDING',
        ...(actionId ? { id: actionId } : {}),
      },
    });

    for (const action of actions) {
      await this.prisma.pendingAction.update({
        where: { id: action.id },
        data: { status: 'REJECTED' },
      });
      await this.events.emit({
        type: 'ACTION_REJECTED',
        actor: 'HUMAN',
        summary: `Action refusée : ${action.name}`,
        payload: { actionId: action.id, alertId, name: action.name },
      });
    }

    const remaining = await this.prisma.pendingAction.count({
      where: { alertId, status: 'PENDING' },
    });
    if (remaining === 0) {
      await this.prisma.alert.update({ where: { id: alertId }, data: { status: 'DISMISSED' } });
    }

    return { alertId, rejected: actions.length };
  }

  private async executeAction(name: string, args: Record<string, any>) {
    if (name === 'freeze_cluster') {
      const customerIds: string[] = args.customerIds ?? [];
      if (customerIds.length > 0) {
        await this.prisma.customer.updateMany({
          where: { id: { in: customerIds } },
          data: { status: 'FROZEN' },
        });
        const openTxs = await this.prisma.transaction.findMany({
          where: { customerId: { in: customerIds }, status: { in: ['PENDING', 'HELD'] } },
        });
        for (const tx of openTxs) {
          await this.prisma.transaction.update({
            where: { id: tx.id },
            data: { status: 'BLOCKED', resolvedAt: new Date() },
          });
          await this.events.emit({
            type: 'TX_BLOCKED',
            actor: 'HUMAN',
            summary: `Retrait bloqué (${tx.amount} $) suite au gel du groupe`,
            payload: { txId: tx.id, customerId: tx.customerId, amount: tx.amount },
          });
        }
        await this.events.emit({
          type: 'CLUSTER_FROZEN',
          actor: 'HUMAN',
          summary: `Groupe de ${customerIds.length} comptes gelé`,
          payload: { customerIds, reason: args.reason },
        });
      }
      return;
    }

    if (name === 'suspend_agent_float') {
      const code = args.code as string;
      if (code) {
        await this.prisma.fieldAgent.update({
          where: { code },
          data: { status: 'SUSPENDED' },
        });
        await this.events.emit({
          type: 'AGENT_FLOAT_SUSPENDED',
          actor: 'HUMAN',
          summary: `Float de l'agent ${code} suspendu`,
          payload: { code, reason: args.reason },
        });
      }
      return;
    }

    if (name === 'activate_rule' && args.ruleId) {
      await this.rules.activate(args.ruleId);
    }
  }
}
