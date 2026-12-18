import { Injectable } from '@nestjs/common';
import { RuleDefinition } from '@mokengeli/shared';
import { AlertsService } from '../alerts/alerts.service';
import { EventsService } from '../events/events.service';
import { GraphService } from '../graph/graph.service';
import { GuardianService } from '../guardian/guardian.service';
import { LlmTool } from '../llm/llm.service';
import { PrismaService } from '../prisma/prisma.service';
import { RulesService } from '../rules/rules.service';

export const BLUE_TOOLS: LlmTool[] = [
  {
    name: 'get_alert_context',
    description: 'Récupère la transaction, le score de risque et les raisons pour une alerte.',
    input_schema: {
      type: 'object',
      properties: { alertId: { type: 'string' } },
      required: ['alertId'],
    },
  },
  {
    name: 'get_cluster',
    description: 'Récupère les comptes liés, les transferts, re-liaisons, montants et victimes en amont.',
    input_schema: {
      type: 'object',
      properties: { customerId: { type: 'string' } },
      required: ['customerId'],
    },
  },
  {
    name: 'get_field_agent',
    description: "Récupère les retraits récents, comptes concernés et score de risque d'un agent de terrain.",
    input_schema: {
      type: 'object',
      properties: { code: { type: 'string' } },
      required: ['code'],
    },
  },
  {
    name: 'hold_transactions',
    description: 'Met en attente (HELD) tous les retraits en cours du groupe.',
    input_schema: {
      type: 'object',
      properties: {
        txIds: { type: 'array', items: { type: 'string' } },
        reason: { type: 'string' },
      },
      required: ['txIds', 'reason'],
    },
  },
  {
    name: 'warn_field_agent',
    description: "Envoie une alerte sur le téléphone de l'agent de terrain.",
    input_schema: {
      type: 'object',
      properties: { code: { type: 'string' }, message: { type: 'string' }, txId: { type: 'string' } },
      required: ['code', 'message'],
    },
  },
  {
    name: 'notify_victims',
    description: 'Prévient les victimes en amont ayant envoyé de l’argent au réseau.',
    input_schema: {
      type: 'object',
      properties: {
        customerIds: { type: 'array', items: { type: 'string' } },
        message: { type: 'string' },
      },
      required: ['customerIds'],
    },
  },
  {
    name: 'ask_account_holders',
    description: 'Demande aux titulaires des comptes anciens du groupe s’ils ont prêté leur compte.',
    input_schema: {
      type: 'object',
      properties: { customerIds: { type: 'array', items: { type: 'string' } } },
      required: ['customerIds'],
    },
  },
  {
    name: 'freeze_cluster',
    description: 'Propose le gel de tous les comptes du groupe (nécessite validation humaine).',
    input_schema: {
      type: 'object',
      properties: {
        customerIds: { type: 'array', items: { type: 'string' } },
        reason: { type: 'string' },
      },
      required: ['customerIds', 'reason'],
    },
  },
  {
    name: 'suspend_agent_float',
    description: "Propose la suspension du float de l'agent de terrain (nécessite validation humaine).",
    input_schema: {
      type: 'object',
      properties: { code: { type: 'string' }, reason: { type: 'string' } },
      required: ['code', 'reason'],
    },
  },
  {
    name: 'propose_rule',
    description: 'Propose une nouvelle règle de détection avec backtest automatique.',
    input_schema: {
      type: 'object',
      properties: {
        definition: { type: 'object' },
        weight: { type: 'number' },
        label: { type: 'string' },
        rationale: { type: 'string' },
      },
      required: ['definition', 'weight', 'label', 'rationale'],
    },
  },
];

@Injectable()
export class BlueToolsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: GraphService,
    private readonly alerts: AlertsService,
    private readonly guardian: GuardianService,
    private readonly rules: RulesService,
    private readonly events: EventsService,
  ) {}

  async run(name: string, input: Record<string, any>, alertId?: string): Promise<any> {
    switch (name) {
      case 'get_alert_context': {
        const alert = await this.prisma.alert.findUniqueOrThrow({ where: { id: input.alertId } });
        const tx =
          alert.entityType === 'TRANSACTION'
            ? await this.prisma.transaction.findUnique({ where: { id: alert.entityId } })
            : null;
        return {
          alertId: alert.id,
          entityType: alert.entityType,
          entityId: alert.entityId,
          score: alert.score,
          reasons: JSON.parse(alert.reasons || '[]'),
          clusterIds: JSON.parse(alert.clusterIds || '[]'),
          transaction: tx,
        };
      }

      case 'get_cluster': {
        const clusterIds = await this.graph.clusterOf(input.customerId);
        const [accounts, transfers, cashouts, victims, oldAccounts] = await Promise.all([
          this.prisma.customer.findMany({
            where: { id: { in: clusterIds } },
            include: { devices: true },
          }),
          this.prisma.transaction.findMany({
            where: {
              type: 'TRANSFER',
              OR: [{ customerId: { in: clusterIds } }, { toCustomerId: { in: clusterIds } }],
            },
          }),
          this.prisma.transaction.findMany({
            where: { type: 'CASHOUT', customerId: { in: clusterIds } },
          }),
          this.graph.upstreamVictims(clusterIds),
          this.graph.oldAccountsIn(clusterIds),
        ]);

        const totalIncomingFromVictims = transfers
          .filter((t) => victims.includes(t.customerId) && t.toCustomerId && clusterIds.includes(t.toCustomerId))
          .reduce((s, t) => s + t.amount, 0);

        return {
          clusterIds,
          accounts: accounts.map((a) => ({
            id: a.id,
            name: a.name,
            phone: a.phone,
            balance: a.balance,
            status: a.status,
            createdAt: a.createdAt,
            deviceCount: a.devices.length,
          })),
          upstreamVictims: victims,
          oldAccounts,
          totalIncomingFromVictims,
          cashouts: cashouts.map((c) => ({
            id: c.id,
            customerId: c.customerId,
            agentCode: c.agentCode,
            amount: c.amount,
            status: c.status,
          })),
        };
      }

      case 'get_field_agent': {
        const agent = await this.prisma.fieldAgent.findUniqueOrThrow({ where: { code: input.code } });
        const hourAgo = new Date(Date.now() - 3600 * 1000);
        const recentCashouts = await this.prisma.transaction.findMany({
          where: { type: 'CASHOUT', agentCode: input.code, createdAt: { gte: hourAgo } },
        });
        return {
          agent,
          recentCashoutsCount: recentCashouts.length,
          distinctAccountsCount: new Set(recentCashouts.map((c) => c.customerId)).size,
          recentCashouts,
        };
      }

      case 'hold_transactions': {
        const txIds: string[] = input.txIds ?? [];
        if (txIds.length === 0) return { held: 0 };
        const txs = await this.prisma.transaction.findMany({
          where: { id: { in: txIds }, status: { in: ['PENDING', 'HELD'] } },
        });
        for (const tx of txs) {
          if (tx.status !== 'HELD') {
            await this.prisma.transaction.update({ where: { id: tx.id }, data: { status: 'HELD' } });
            await this.events.emit({
              type: 'TX_HELD',
              actor: 'BLUE',
              summary: `Retrait de ${tx.amount} $ mis en attente (${input.reason})`,
              payload: { txId: tx.id, customerId: tx.customerId, reason: input.reason },
            });
          }
        }
        return { held: txs.length, txIds: txs.map((t) => t.id) };
      }

      case 'warn_field_agent': {
        const txId = input.txId ?? (await this.findLatestHeldTxForAgent(input.code));
        if (!txId) return { warned: false, reason: 'No target transaction' };
        const notif = await this.guardian.warnFieldAgent(input.code, txId, undefined, input.message);
        return { warned: true, notificationId: notif.id };
      }

      case 'notify_victims': {
        const notifs = await this.guardian.notifyVictims(input.customerIds ?? [], input.message);
        return { notified: notifs.length, notificationIds: notifs.map((n) => n.id) };
      }

      case 'ask_account_holders': {
        const notifs = await this.guardian.askAccountHolders(input.customerIds ?? []);
        return { asked: notifs.length, notificationIds: notifs.map((n) => n.id) };
      }

      case 'freeze_cluster': {
        if (!alertId) throw new Error('alertId required for freeze_cluster');
        const action = await this.alerts.createPendingAction({
          alertId,
          name: 'freeze_cluster',
          args: { customerIds: input.customerIds ?? [], reason: input.reason },
          rationale: input.reason ?? 'Gel préventif du réseau de mules',
        });
        return { pendingApproval: true, actionId: action.id };
      }

      case 'suspend_agent_float': {
        if (!alertId) throw new Error('alertId required for suspend_agent_float');
        const action = await this.alerts.createPendingAction({
          alertId,
          name: 'suspend_agent_float',
          args: { code: input.code, reason: input.reason },
          rationale: input.reason ?? 'Suspension temporaire du float agent',
        });
        return { pendingApproval: true, actionId: action.id };
      }

      case 'propose_rule': {
        const rule = await this.rules.propose({
          label: input.label,
          definition: input.definition as RuleDefinition,
          weight: Number(input.weight ?? 60),
          rationale: input.rationale ?? 'Règle proposée par l’agent Bleu',
        });
        return rule;
      }

      default:
        throw new Error(`Unknown Blue tool: ${name}`);
    }
  }

  private async findLatestHeldTxForAgent(code: string): Promise<string | null> {
    const tx = await this.prisma.transaction.findFirst({
      where: { type: 'CASHOUT', agentCode: code, status: { in: ['HELD', 'PENDING'] } },
      orderBy: { createdAt: 'desc' },
    });
    return tx?.id ?? null;
  }
}
