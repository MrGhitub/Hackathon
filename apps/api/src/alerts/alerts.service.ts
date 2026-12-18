import { Injectable, NotFoundException } from '@nestjs/common';
import { ACTION_LABELS, type RiskResult } from '@mokengeli/shared';
import { PrismaService } from '../prisma.service';
import { EventsService } from '../events/events.service';
import { parse } from '../util';

export { ACTION_LABELS };

@Injectable()
export class AlertsService {
  constructor(private prisma: PrismaService, private events: EventsService) {}

  async raise(entityType: 'TRANSACTION' | 'CLUSTER' | 'AGENT' | 'DEVICE', entityId: string, risk: Pick<RiskResult, 'score' | 'reasons'>, clusterIds: string[], summary: string, severity = 2) {
    const alert = await this.prisma.alert.create({
      data: { entityType, entityId, score: risk.score, reasons: JSON.stringify(risk.reasons), clusterIds: JSON.stringify(clusterIds), severity },
    });
    await this.events.emit({ type: 'ALERT_RAISED', actor: 'SYSTEM', summary, payload: { alertId: alert.id, entityType, entityId, score: risk.score, clusterIds, severity } });
    return alert;
  }

  /** Alerte ouverte qui couvre déjà ce compte (évite de relancer l'agent Bleu pour chaque retrait du même réseau). */
  async openForCustomer(customerId: string) {
    const open = await this.prisma.alert.findMany({ where: { status: 'OPEN', entityType: { in: ['TRANSACTION', 'CLUSTER'] } }, orderBy: { createdAt: 'desc' } });
    return open.find((a) => parse<string[]>(a.clusterIds, []).includes(customerId));
  }

  async get(id: string) {
    const a = await this.prisma.alert.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('alerte inconnue');
    return a;
  }

  async setExplanation(id: string, text: string) {
    await this.prisma.alert.update({ where: { id }, data: { explanation: text } });
  }

  async addToCluster(id: string, ids: string[]) {
    const a = await this.get(id);
    const set = new Set([...parse<string[]>(a.clusterIds, []), ...ids]);
    await this.prisma.alert.update({ where: { id }, data: { clusterIds: JSON.stringify([...set]) } });
  }

  /** Demande en attente. level 3 = attend un ingénieur ; level 2 = exécutée seule à autoAt si personne ne décide. */
  async createPending(alertId: string, name: string, args: Record<string, any>, rationale: string,
    o: { level?: number; autoAt?: Date | null; playbookId?: string | null } = {}) {
    const keyOf = (n: string, a: any, aId: string) => JSON.stringify(n === 'suspend_agent_float' ? { code: a.code } : n === 'activate_rule' ? { ruleId: a.ruleId }
      : n === 'freeze_account' ? { customerId: a.customerId } : { alertId: aId });
    const existing = await this.prisma.pendingAction.findMany({ where: { name, status: 'PENDING' } });
    const key = keyOf(name, args, alertId);
    const dup = existing.find((p) => keyOf(name, parse<any>(p.args, {}), p.alertId) === key);
    if (dup) {
      if (name === 'freeze_cluster') await this.prisma.pendingAction.update({ where: { id: dup.id }, data: { args: JSON.stringify(args) } });
      return { pendingActionId: dup.id, status: 'DÉJÀ EN ATTENTE DE VALIDATION HUMAINE' };
    }
    const level = o.level ?? 3;
    const p = await this.prisma.pendingAction.create({ data: { alertId, name, args: JSON.stringify(args), rationale, level, autoAt: o.autoAt ?? null, playbookId: o.playbookId ?? null } });
    const label = ACTION_LABELS[name] ?? name;
    await this.events.emit({ type: 'ACTION_PENDING_APPROVAL', actor: 'BLUE',
      summary: level === 2 ? `Niveau 2 : « ${label} » sera exécuté seul dans ${Math.round(((o.autoAt?.getTime() ?? Date.now()) - Date.now()) / 1000)} s sauf décision d'un ingénieur`
        : `En attente de validation : ${label}`,
      payload: { alertId, actionId: p.id, name, args, level, autoAt: o.autoAt ?? null } });
    return { pendingActionId: p.id, status: level === 2 ? 'EXÉCUTION AUTOMATIQUE À ÉCHÉANCE SAUF DÉCISION HUMAINE' : 'EN ATTENTE DE VALIDATION HUMAINE' };
  }

  /** Relève la gravité d'une alerte et mémorise les playbooks déclenchés. */
  async bumpSeverity(id: string, severity: number, playbookIds: string[]) {
    const a = await this.get(id);
    const pbs = [...new Set([...parse<string[]>(a.playbooks, []), ...playbookIds])];
    await this.prisma.alert.update({ where: { id }, data: { severity: Math.max(a.severity, severity), playbooks: JSON.stringify(pbs) } });
  }

  async list() {
    const [alerts, actions, customers, logs] = await Promise.all([
      this.prisma.alert.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }),
      this.prisma.pendingAction.findMany({ orderBy: { createdAt: 'asc' } }),
      this.prisma.customer.findMany({ select: { id: true, name: true, status: true } }),
      this.prisma.actionLog.findMany({ orderBy: { createdAt: 'asc' } }),
    ]);
    const name = new Map(customers.map((c) => [c.id, c]));
    return alerts.map((a) => ({
      ...a,
      reasons: parse(a.reasons, []),
      cluster: parse<string[]>(a.clusterIds, []).map((id) => ({ id, name: name.get(id)?.name ?? id, status: name.get(id)?.status })),
      clusterIds: undefined,
      playbooks: parse<string[]>(a.playbooks, []),
      actions: actions.filter((p) => p.alertId === a.id).map((p) => ({ ...p, args: parse(p.args, {}), label: ACTION_LABELS[p.name] ?? p.name })),
      executed: logs.filter((l) => l.alertId === a.id).map((l) => ({ ...l, args: parse(l.args, {}), undo: undefined, reversible: !!l.undo && l.status === 'DONE', label: ACTION_LABELS[l.name] ?? l.name })),
    }));
  }
}
