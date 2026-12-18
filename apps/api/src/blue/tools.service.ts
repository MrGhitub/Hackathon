// Les 10 outils de l'agent Bleu (spec §9.1). Les actions lourdes créent une PendingAction (validation humaine).
import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { EventsService } from '../events/events.service';
import { AlertsService } from '../alerts/alerts.service';
import { GuardianService } from '../guardian/guardian.service';
import { GraphService } from '../graph/graph.service';
import { RiskService } from '../risk/risk.service';
import { RulesService } from '../rules/rules.service';
import type { ToolSpec } from '../llm/llm.service';
import { ActionsService } from '../actions/actions.service';
import { METRICS } from '@mokengeli/shared';
import { HOUR, money, parse } from '../util';

const str = { type: 'string' };
const strArr = { type: 'array', items: { type: 'string' } };
const obj = (properties: Record<string, any>, required: string[]) => ({ type: 'object', properties, required, additionalProperties: false });

export const BLUE_TOOLS: ToolSpec[] = [
  { name: 'get_alert_context', description: "Transaction de l'alerte, score et raisons.", input_schema: obj({ alertId: str }, ['alertId']) },
  { name: 'get_cluster', description: 'Comptes liés au client, liens (transferts, re-liaisons, retraits synchronisés), montants, victimes en amont.', input_schema: obj({ customerId: str }, ['customerId']) },
  { name: 'get_field_agent', description: "Retraits récents chez l'agent de terrain, comptes concernés, score de l'agent.", input_schema: obj({ code: str }, ['code']) },
  { name: 'hold_transactions', description: 'Met en attente des retraits en cours (réversible).', input_schema: obj({ txIds: strArr, reason: str }, ['txIds', 'reason']) },
  { name: 'warn_field_agent', description: "Message sur le téléphone de l'agent de terrain (réversible).", input_schema: obj({ code: str, message: str }, ['code', 'message']) },
  { name: 'notify_victims', description: 'Prévient les victimes en amont (réversible).', input_schema: obj({ customerIds: strArr, message: str }, ['customerIds', 'message']) },
  { name: 'ask_account_holders', description: "Demande aux titulaires des comptes anciens du groupe s'ils ont prêté leur compte.", input_schema: obj({ customerIds: strArr }, ['customerIds']) },
  { name: 'freeze_cluster', description: 'Gèle tous les comptes du groupe. VALIDATION HUMAINE : crée une demande en attente.', input_schema: obj({ customerIds: strArr, reason: str }, ['customerIds', 'reason']) },
  { name: 'suspend_agent_float', description: "Suspend le float de l'agent de terrain. VALIDATION HUMAINE : crée une demande en attente.", input_schema: obj({ code: str, reason: str }, ['code', 'reason']) },
  { name: 'propose_rule', description: `Propose une règle de détection. VALIDATION HUMAINE. definition = { metric, op, value, when: [] } avec metric parmi : ${METRICS.join(', ')} ; op parmi <, <=, >, >=, ==.`,
    input_schema: obj({ definition: { type: 'object' }, weight: { type: 'number' }, label: str, rationale: str }, ['definition', 'weight', 'label', 'rationale']) },
];

export interface ToolCtx { alertId: string }

@Injectable()
export class ToolsService {
  constructor(private prisma: PrismaService, private events: EventsService, private alerts: AlertsService, private guardian: GuardianService,
    private graph: GraphService, private risk: RiskService, private rules: RulesService, private actions: ActionsService) {}

  async run(name: string, input: any, ctx: ToolCtx): Promise<unknown> {
    const a = input ?? {};
    const need = (k: string, t: 'string' | 'array') => {
      if (t === 'string' && typeof a[k] !== 'string') throw new BadRequestException(`${k} manquant`);
      if (t === 'array' && (!Array.isArray(a[k]) || a[k].some((x: any) => typeof x !== 'string'))) throw new BadRequestException(`${k} doit être une liste d'identifiants`);
    };
    const auto = { alertId: ctx.alertId, level: 1, mode: 'AUTO' as const, actor: 'BLUE' as const };
    switch (name) {
      case 'get_alert_context': need('alertId', 'string'); return this.alertContext(a.alertId);
      case 'get_cluster': need('customerId', 'string'); return this.clusterContext(a.customerId);
      case 'get_field_agent': need('code', 'string'); return this.agentContext(a.code);
      case 'hold_transactions': need('txIds', 'array'); return this.actions.execute('hold_transactions', { txIds: a.txIds, reason: String(a.reason ?? '') }, auto);
      case 'warn_field_agent': need('code', 'string'); return this.actions.execute('warn_field_agent', { code: a.code, message: a.message }, auto);
      case 'notify_victims': need('customerIds', 'array'); return this.actions.execute('notify_victims', { customerIds: a.customerIds, message: a.message }, auto);
      case 'ask_account_holders': need('customerIds', 'array'); return this.actions.execute('ask_account_holders', { customerIds: a.customerIds }, auto);
      case 'freeze_cluster': {
        need('customerIds', 'array');
        await this.alerts.addToCluster(ctx.alertId, a.customerIds);
        // proposé par l'IA hors politique : toujours soumis à un ingénieur (niveau 3)
        return this.actions.request(ctx.alertId, 'freeze_cluster', { customerIds: a.customerIds, reason: String(a.reason ?? '') }, { level: 3, rationale: String(a.reason ?? '') });
      }
      case 'suspend_agent_float': {
        need('code', 'string');
        // garde-fou : au moins 3 comptes du groupe ont retiré chez cet agent
        const alert = await this.alerts.get(ctx.alertId);
        const n = await this.clusterCashoutsAt(a.code, parse(alert.clusterIds, []));
        if (n < 3) return { ok: false, info: `seulement ${n} compte(s) du groupe ont retiré chez ${a.code} : proposition refusée (minimum 3)` };
        return this.actions.request(ctx.alertId, 'suspend_agent_float', { code: a.code, reason: String(a.reason ?? '') }, { level: 3, rationale: String(a.reason ?? '') });
      }
      case 'propose_rule': {
        const { rule } = await this.rules.propose(a);
        const pend = await this.actions.request(ctx.alertId, 'activate_rule', { ruleId: rule.id }, { level: 3, rationale: String(a.rationale ?? '') });
        return { ...pend, ruleId: rule.id, backtest: rule.backtest };
      }
      default: throw new BadRequestException(`outil inconnu : ${name}`);
    }
  }

  async clusterCashoutsAt(code: string, cluster: string[]) {
    const rows = await this.prisma.transaction.findMany({ where: { type: 'CASHOUT', agentCode: code, customerId: { in: cluster } }, select: { customerId: true } });
    return new Set(rows.map((r) => r.customerId)).size;
  }

  async alertContext(alertId: string) {
    const alert = await this.alerts.get(alertId);
    const tx = alert.entityType === 'TRANSACTION' ? await this.prisma.transaction.findUnique({ where: { id: alert.entityId } }) : null;
    const c = tx && (await this.prisma.customer.findUnique({ where: { id: tx.customerId } }));
    return {
      alertId, type: alert.entityType, score: alert.score, reasons: parse(alert.reasons, []),
      transaction: tx && { id: tx.id, type: tx.type, customerId: tx.customerId, customerName: c?.name, amount: tx.amount, agentCode: tx.agentCode, status: tx.status },
    };
  }

  async clusterContext(customerId: string) {
    const cluster = await this.graph.clusterOf(customerId);
    const snap = await this.risk.snapshot();
    const now = new Date();
    const set = new Set(cluster);
    const accounts = cluster.map((id) => {
      const c = snap.customer(id)!;
      const ins = snap.inflows24(id, now);
      return {
        id, name: c.name, ageDays: Math.round(snap.ageH(id, now) / 24), status: c.status,
        reboundHoursAgo: snap.rebindAgeH(id, now) < 1e8 ? Math.round(snap.rebindAgeH(id, now)) : null,
        received24h: ins.reduce((s, t) => s + t.amount, 0), usualDailyInflow: c.avgInflow, distinctSenders24h: new Set(ins.map((t) => t.customerId)).size,
      };
    });
    const transfers = snap.txs.filter((t) => t.type === 'TRANSFER' && t.status === 'COMPLETED' && t.toCustomerId && (set.has(t.toCustomerId) || set.has(t.customerId)))
      .map((t) => ({ from: snap.customer(t.customerId)?.name, to: snap.customer(t.toCustomerId!)?.name, amount: t.amount, insideCluster: set.has(t.customerId) && set.has(t.toCustomerId!) }));
    const cashouts = snap.txs.filter((t) => t.type === 'CASHOUT' && set.has(t.customerId))
      .map((t) => ({ txId: t.id, customer: snap.customer(t.customerId)?.name, agentCode: t.agentCode, amount: t.amount, status: t.status }));
    const victims = await this.graph.upstreamVictims(cluster);
    const old = await this.graph.oldAccountsIn(cluster);
    return {
      clusterSize: cluster.length, customerIds: cluster, accounts, transfers, cashouts,
      upstreamVictimIds: victims, upstreamVictims: victims.map((id) => snap.customer(id)?.name),
      oldAccountIds: old,
      moneyAtStake: snap.txs.filter((t) => t.type === 'TRANSFER' && t.status === 'COMPLETED' && t.toCustomerId && set.has(t.toCustomerId) && !set.has(t.customerId))
        .reduce((s, t) => s + t.amount, 0),
    };
  }

  async agentContext(code: string) {
    const agent = await this.prisma.fieldAgent.findUnique({ where: { code } });
    if (!agent) throw new BadRequestException('agent inconnu');
    const recent = await this.prisma.transaction.findMany({ where: { agentCode: code, type: 'CASHOUT', createdAt: { gt: new Date(Date.now() - 2 * HOUR) } }, orderBy: { createdAt: 'asc' } });
    const names = new Map((await this.prisma.customer.findMany({ where: { id: { in: recent.map((t) => t.customerId) } } })).map((c) => [c.id, c.name]));
    return { code, name: agent.name, zone: agent.zone, float: agent.float, status: agent.status, risk: agent.risk,
      recentCashouts: recent.map((t) => ({ txId: t.id, customer: names.get(t.customerId), customerId: t.customerId, amount: t.amount, status: t.status })) };
  }
}
