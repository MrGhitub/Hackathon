// Moteur de politique : pour une transaction, trouve les playbooks actifs qui s'appliquent et lance leurs actions
// avec le bon niveau d'autonomie. Déterministe : fonctionne pareil avec ou sans LLM.
import { Injectable } from '@nestjs/common';
import { ACTION_LABELS, type Features } from '@mokengeli/shared';
import { PrismaService } from '../prisma.service';
import { EventsService } from '../events/events.service';
import { AlertsService } from '../alerts/alerts.service';
import { RiskService } from '../risk/risk.service';
import { ActionsService } from '../actions/actions.service';
import { PlaybooksService, type ActivePlaybook } from '../policy/playbooks.service';
import { ToolsService } from './tools.service';

@Injectable()
export class PolicyEngine {
  constructor(private prisma: PrismaService, private events: EventsService, private alerts: AlertsService, private risk: RiskService,
    private actions: ActionsService, private playbooks: PlaybooksService, private tools: ToolsService) {}

  async features(txId: string): Promise<Features | null> {
    const tx = await this.prisma.transaction.findUnique({ where: { id: txId } });
    if (!tx) return null;
    const snap = await this.risk.snapshot();
    return snap.features(tx, new Date(), { linkOnSyncCashout: await this.risk.linkOnSyncCashout() });
  }

  /** Applique la politique à une transaction rattachée à une alerte. Renvoie les playbooks déclenchés. */
  async apply(alertId: string, txId: string): Promise<ActivePlaybook[]> {
    const tx = await this.prisma.transaction.findUnique({ where: { id: txId } });
    const f = await this.features(txId);
    if (!tx || !f) return [];
    const matched = await this.playbooks.match(f);
    if (!matched.length) return [];
    const cl: any = await this.tools.clusterContext(tx.customerId);
    const cluster: string[] = cl.customerIds;
    const lines: string[] = [];
    for (const pb of matched) {
      const done: string[] = [];
      for (const name of pb.actions) {
        let args: Record<string, any> | null = null;
        switch (name) {
          case 'hold_transactions': {
            const open = await this.prisma.transaction.findMany({ where: { type: 'CASHOUT', customerId: { in: cluster }, status: { in: ['PENDING', 'HELD'] } } });
            args = { txIds: [...new Set([tx.id, ...open.map((t) => t.id)])], reason: pb.name };
            break;
          }
          case 'warn_field_agent': args = tx.agentCode ? { txId: tx.id, code: tx.agentCode, message: '' } : null; break;
          case 'notify_victims': args = cl.upstreamVictimIds.length ? { customerIds: cl.upstreamVictimIds, message: '' } : null; break;
          case 'ask_account_holders': {
            const ids = cluster.length > 1 ? cl.oldAccountIds : [tx.customerId];
            args = ids.length ? { customerIds: ids } : null;
            break;
          }
          case 'freeze_account': args = { customerId: tx.customerId, reason: pb.name }; break;
          case 'freeze_cluster': args = cluster.length > 1 ? { customerIds: cluster, reason: `${pb.name} : ${cluster.length} comptes liés` } : null; break;
          case 'suspend_agent_float': args = tx.agentCode ? { code: tx.agentCode, reason: pb.name } : null; break;
        }
        if (!args) continue;
        await this.actions.perform(alertId, name, args, { level: pb.severity, playbookId: pb.id, rationale: `${pb.id} « ${pb.name} » (niveau ${pb.severity})` });
        done.push(ACTION_LABELS[name] ?? name);
      }
      lines.push(`${pb.id} ${pb.name} (N${pb.severity})`);
      if (pb.severity >= 3) await this.actions.escalate(alertId, `${pb.id} « ${pb.name} » : niveau 3, décision humaine requise`);
    }
    await this.alerts.bumpSeverity(alertId, Math.max(...matched.map((p) => p.severity)), matched.map((p) => p.id));
    return matched;
  }
}
