// Vue « Bleu/Vert » des alertes du backend de l'équipe : gravité, escalade, demandes avec niveau, liste enrichie.
// Les alertes restent celles de la table Alert de l'équipe ; on n'y ajoute que des colonnes optionnelles.
import { Injectable, NotFoundException } from '@nestjs/common';
import { EventsService } from '../events/events.service';
import { PrismaService } from '../prisma/prisma.service';
import { ACTION_LABELS } from './contract';
import { emit, parse } from './util';

@Injectable()
export class BvAlertsService {
  constructor(private prisma: PrismaService, private events: EventsService) {}

  /** Alerte levée par une protection Bleu/Vert (appareil, réputation…). Même table et même événement que l'équipe. */
  async raise(entityType: string, entityId: string, risk: { score: number; reasons: any[] }, clusterIds: string[], summary: string, severity = 2) {
    const alert = await this.prisma.alert.create({
      data: { entityType, entityId, score: risk.score, reasons: JSON.stringify(risk.reasons), clusterIds: JSON.stringify(clusterIds), severity },
    });
    await emit(this.events, { type: 'ALERT_RAISED', actor: 'SYSTEM', summary,
      payload: { alertId: alert.id, entityType, entityId, score: risk.score, clusterIds, reasons: risk.reasons, severity, source: 'BLEU_VERT' } });
    return alert;
  }

  async get(id: string) {
    const a = await this.prisma.alert.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('alerte inconnue');
    return a;
  }

  async setExplanation(id: string, text: string) {
    await this.prisma.alert.update({ where: { id }, data: { explanation: text } });
  }

  /** Demande en attente. level 3 = attend un ingénieur ; level 2 = exécutée seule à autoAt si personne ne décide. */
  async createPending(alertId: string, name: string, args: Record<string, any>, rationale: string,
    o: { level?: number; autoAt?: Date | null; playbookId?: string | null } = {}) {
    const keyOf = (n: string, a: any, aId: string) => JSON.stringify(n === 'suspend_agent_float' ? { code: a.code } : n === 'activate_rule' ? { ruleId: a.ruleId }
      : n === 'freeze_account' ? { customerId: a.customerId } : n === 'freeze_cluster' ? [...(a.customerIds ?? [])].sort() : { alertId: aId });
    const existing = await this.prisma.pendingAction.findMany({ where: { name, status: 'PENDING' } });
    const key = keyOf(name, args, alertId);
    const dup = existing.find((p) => keyOf(name, parse<any>(p.args, {}), p.alertId) === key || (name === 'freeze_cluster' && p.alertId === alertId));
    const level = o.level ?? 3;
    if (dup) {
      // une demande déjà créée (par l'agent Bleu de l'équipe ou par nous) prend le niveau le plus strict
      const lvl = Math.max(dup.level, level);
      await this.prisma.pendingAction.update({ where: { id: dup.id }, data: {
        args: name === 'freeze_cluster' ? JSON.stringify(args) : dup.args, level: lvl, autoAt: lvl === 2 ? dup.autoAt ?? o.autoAt ?? null : null,
        playbookId: dup.playbookId ?? o.playbookId ?? null } });
      return { pendingActionId: dup.id, status: 'DÉJÀ EN ATTENTE DE VALIDATION HUMAINE' };
    }
    const p = await this.prisma.pendingAction.create({ data: { alertId, name, args: JSON.stringify(args), rationale, level, autoAt: o.autoAt ?? null, playbookId: o.playbookId ?? null } });
    const label = ACTION_LABELS[name] ?? name;
    await emit(this.events, { type: 'ACTION_PENDING_APPROVAL', actor: 'BLUE',
      summary: level === 2 ? `Niveau 2 : « ${label} » sera exécuté seul dans ${Math.round(((o.autoAt?.getTime() ?? Date.now()) - Date.now()) / 1000)} s sauf décision d'un ingénieur`
        : `En attente de validation : ${label}`,
      payload: { alertId, actionId: p.id, name, args, level, autoAt: o.autoAt ?? null, source: 'BLEU_VERT' } });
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
      this.prisma.alert.findMany({ orderBy: { createdAt: 'desc' }, take: 80 }),
      this.prisma.pendingAction.findMany({ orderBy: { createdAt: 'asc' } }),
      this.prisma.customer.findMany({ select: { id: true, name: true, status: true } }),
      this.prisma.actionLog.findMany({ orderBy: { createdAt: 'asc' } }),
    ]);
    const byId = new Map(customers.map((c) => [c.id, c]));
    return alerts.map((a) => ({
      ...a,
      // « mis à jour » = dernière action ou décision sur l'incident (et pas sa date de création)
      updatedAt: new Date(Math.max(a.createdAt.getTime(), ...actions.filter((p) => p.alertId === a.id).map((p) => p.createdAt.getTime()),
        ...logs.filter((l) => l.alertId === a.id).map((l) => (l.rolledBackAt ?? l.createdAt).getTime()))).toISOString(),
      reasons: parse(a.reasons, []),
      cluster: parse<string[]>(a.clusterIds, []).map((id) => ({ id, name: byId.get(id)?.name ?? id, status: byId.get(id)?.status })),
      clusterIds: undefined,
      playbooks: parse<string[]>(a.playbooks, []),
      actions: actions.filter((p) => p.alertId === a.id).map((p) => ({ ...p, args: parse(p.args, {}), label: ACTION_LABELS[p.name] ?? p.name })),
      executed: logs.filter((l) => l.alertId === a.id).map((l) => ({ ...l, args: parse(l.args, {}), undo: undefined, reversible: !!l.undo && l.status === 'DONE', label: ACTION_LABELS[l.name] ?? l.name })),
    }));
  }
}
