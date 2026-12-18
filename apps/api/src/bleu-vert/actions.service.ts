// Toutes les actions de l'IA passent ici : niveau de gravité → autonomie, journal, annulation.
//  - actions légères (mise en attente, messages) : exécutées tout de suite, quel que soit le niveau ;
//  - actions lourdes (gel, suspension) : niveau 1 = tout de suite, niveau 2 = seule après le délai si personne
//    ne décide, niveau 3 = relayée aux ingénieurs, rien sans validation.
// Chaque action exécutée est journalisée avec de quoi l'annuler (bouton « Annuler » de la vue ingénieur).
import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ACTION_LABELS, LIGHT_ACTIONS, type PlaybookAction } from './contract';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import { GuardianService } from '../guardian/guardian.service';
import { RulesService } from '../rules/rules.service';
import { BvAlertsService } from './bv-alerts.service';
import { DEMO } from './config';
import { emit as emitEv, money, parse } from './util';

export type Mode = 'AUTO' | 'AFTER_DELAY' | 'APPROVED';
export interface ActMeta { alertId?: string; playbookId?: string | null; level: number; mode: Mode; actor: 'BLUE' | 'HUMAN' }

const HEAVY = ['freeze_account', 'freeze_cluster', 'suspend_agent_float', 'activate_rule'];

@Injectable()
export class ActionsService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Actions');
  private timer?: NodeJS.Timeout;
  private sweeping = false;

  constructor(private prisma: PrismaService, private events: EventsService, private alerts: BvAlertsService,
    private guardian: GuardianService, private rules: RulesService) {}

  private emit(e: { type: string; actor: string; summary: string; payload?: Record<string, any> }) { return emitEv(this.events, e); }

  onModuleInit() {
    this.timer = setInterval(() => void this.sweep().catch((e) => this.log.error(e?.message ?? e)), 2000);
    this.timer.unref?.();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  isLight(name: string) { return (LIGHT_ACTIONS as string[]).includes(name); }

  /** Applique une action demandée par un playbook (ou par l'IA) selon son niveau. */
  async perform(alertId: string, name: PlaybookAction | 'activate_rule', args: Record<string, any>, o: { level: number; playbookId?: string | null; rationale: string }) {
    if (this.isLight(name)) return this.execute(name, args, { alertId, playbookId: o.playbookId, level: o.level, mode: 'AUTO', actor: 'BLUE' });
    if (!HEAVY.includes(name)) throw new BadRequestException(`action inconnue : ${name}`);
    if (await this.alreadyCovered(alertId, name, args)) return { ok: true, info: 'déjà fait ou déjà demandé' };
    if (o.level <= 1) return this.execute(name, args, { alertId, playbookId: o.playbookId, level: 1, mode: 'AUTO', actor: 'BLUE' });
    return this.request(alertId, name, args, o);
  }

  /** Évite les doublons : compte déjà gelé, gel déjà demandé, agent déjà suspendu. */
  private async alreadyCovered(alertId: string, name: string, args: any) {
    if (name === 'freeze_account') {
      const c = await this.prisma.customer.findUnique({ where: { id: args.customerId } });
      if (!c || c.status === 'FROZEN') return true;
    }
    if (name === 'suspend_agent_float') {
      const a = await this.prisma.fieldAgent.findUnique({ where: { code: args.code } });
      if (!a || a.status === 'SUSPENDED') return true;
    }
    return false;
  }

  /** Crée une demande (niveau 2 : exécution seule à l'échéance ; niveau 3 : escalade aux ingénieurs). */
  async request(alertId: string, name: string, args: Record<string, any>, o: { level: number; playbookId?: string | null; rationale: string }) {
    const level = o.level >= 3 ? 3 : 2;
    const autoAt = level === 2 ? new Date(Date.now() + DEMO.level2DelaySec * 1000) : null;
    const res = await this.alerts.createPending(alertId, name, args, o.rationale, { level, autoAt, playbookId: o.playbookId ?? null });
    if (level === 3) await this.escalate(alertId, `${ACTION_LABELS[name] ?? name} attend la décision d'un ingénieur`);
    return res;
  }

  async escalate(alertId: string, why: string) {
    const a = await this.alerts.get(alertId);
    if (a.escalated) return;
    await this.prisma.alert.update({ where: { id: alertId }, data: { escalated: true, severity: Math.max(a.severity, 3) } });
    await this.prisma.notification.create({ data: { target: 'ENGINEER', targetId: 'astreinte', category: 'ESCALATION', title: 'Alerte niveau 3', message: why } });
    await this.emit({ type: 'ALERT_ESCALATED', actor: 'BLUE', summary: `Alerte niveau 3 relayée aux ingénieurs : ${why}`, payload: { alertId } });
  }

  /** Décision d'un ingénieur sur une demande en attente (ou exécution seule à l'échéance du niveau 2). */
  async decide(pendingId: string, approve: boolean, by: 'HUMAN' | 'AUTO', autoMode: Mode = 'AFTER_DELAY') {
    const p = await this.prisma.pendingAction.findUnique({ where: { id: pendingId } });
    if (!p) throw new NotFoundException('action inconnue');
    if (p.status !== 'PENDING') return { ok: false, info: 'déjà décidée' };
    await this.prisma.pendingAction.update({ where: { id: p.id }, data: { status: approve ? 'APPROVED' : 'REJECTED', decidedBy: by } });
    const label = ACTION_LABELS[p.name] ?? p.name;
    if (approve) {
      await this.execute(p.name, parse(p.args, {}), { alertId: p.alertId, playbookId: p.playbookId, level: p.level,
        mode: by === 'AUTO' ? autoMode : 'APPROVED', actor: by === 'AUTO' ? 'BLUE' : 'HUMAN' });
    }
    await this.emit({ type: approve ? 'ACTION_APPROVED' : 'ACTION_REJECTED', actor: by === 'AUTO' ? 'BLUE' : 'HUMAN',
      summary: by === 'AUTO' ? (autoMode === 'AUTO' ? `Niveau 1 : l'IA exécute seule « ${label} » (annulable)` : `Niveau 2 : aucun ingénieur n'a décidé à temps, l'IA exécute « ${label} »`) : `${approve ? 'Validé' : 'Refusé'} par un ingénieur : ${label}`,
      payload: { alertId: p.alertId, actionId: p.id, name: p.name, args: parse(p.args, {}), logged: true } });
    const left = await this.prisma.pendingAction.count({ where: { alertId: p.alertId, status: 'PENDING' } });
    if (!left) await this.prisma.alert.update({ where: { id: p.alertId }, data: { status: 'RESOLVED' } });
    return { ok: true };
  }

  /** Niveau 2 : exécute les demandes arrivées à échéance. */
  async sweep() {
    if (this.sweeping) return 0;
    this.sweeping = true;
    try {
      const due = await this.prisma.pendingAction.findMany({ where: { status: 'PENDING', level: 2, autoAt: { lte: new Date() } } });
      for (const p of due) await this.decide(p.id, true, 'AUTO');
      return due.length;
    } finally { this.sweeping = false; }
  }

  // ------------------------------------------------------------------ exécution + journal

  async execute(name: string, args: any, m: ActMeta): Promise<any> {
    switch (name) {
      case 'hold_transactions': return this.hold(args, m);
      case 'warn_field_agent': return this.warn(args, m);
      case 'notify_victims': return this.notifyVictims(args, m);
      case 'ask_account_holders': return this.ask(args, m);
      case 'freeze_account': return this.freeze([args.customerId], args.reason, name, args, m);
      case 'freeze_cluster': return this.freeze(args.customerIds ?? [], args.reason, name, args, m);
      case 'suspend_agent_float': return this.suspend(args, m);
      case 'activate_rule': {
        const r = await this.prisma.rule.findUnique({ where: { id: args.ruleId } });
        await this.rules.activate(args.ruleId);
        await this.record(name, args, m, `Règle ${args.ruleId} activée`, { ruleId: args.ruleId, wasActive: r?.active ?? false });
        return { ok: true };
      }
      default: throw new BadRequestException(`action inconnue : ${name}`);
    }
  }

  private async record(name: string, args: any, m: ActMeta, summary: string, undo: Record<string, any> | null) {
    const log = await this.prisma.actionLog.create({ data: {
      alertId: m.alertId ?? null, playbookId: m.playbookId ?? null, name, args: JSON.stringify(args ?? {}), level: m.level, mode: m.mode, actor: m.actor,
      summary, undo: undo ? JSON.stringify(undo) : null,
    } });
    const how = m.mode === 'AUTO' ? `niveau ${m.level}, automatique` : m.mode === 'AFTER_DELAY' ? 'niveau 2, après délai' : 'validé par un ingénieur';
    await this.emit({ type: 'ACTION_EXECUTED', actor: m.actor, summary: `${summary} (${how})`,
      payload: { actionLogId: log.id, alertId: m.alertId, name, level: m.level, mode: m.mode, playbookId: m.playbookId, reversible: !!undo } });
    return log;
  }

  private async hold(args: any, m: ActMeta) {
    const ids: string[] = Array.isArray(args.txIds) ? args.txIds : [];
    const txs = await this.prisma.transaction.findMany({ where: { id: { in: ids }, type: 'CASHOUT', status: { in: ['PENDING', 'HELD'] } } });
    const newly = txs.filter((t) => t.status === 'PENDING');
    for (const t of newly) {
      await this.prisma.transaction.update({ where: { id: t.id }, data: { status: 'HELD' } });
      await this.emit({ type: 'TX_HELD', actor: 'BLUE', summary: `Retrait de ${money(t.amount)} mis en attente : ${args.reason ?? ''}`, payload: { txId: t.id } });
    }
    // un retrait déjà mis en attente par le moteur de règles est aussi « tenu » par cette action : c'est elle qu'on annule pour le libérer
    const known = await this.prisma.actionLog.findMany({ where: { name: 'hold_transactions', status: 'DONE' } });
    const covered = new Set(known.flatMap((l) => parse<any>(l.undo, {}).txIds ?? []));
    const fresh = txs.filter((t) => !covered.has(t.id));
    if (fresh.length) {
      const total = fresh.reduce((s, t) => s + t.amount, 0);
      await this.record('hold_transactions', args, m, `${fresh.length} retrait(s) en attente (${money(total)})`, { txIds: fresh.map((t) => t.id) });
    }
    return { ok: true, held: txs.map((t) => t.id) };
  }

  private async warn(args: any, m: ActMeta) {
    const tx = args.txId ? await this.prisma.transaction.findUnique({ where: { id: args.txId } })
      : await this.prisma.transaction.findFirst({ where: { agentCode: args.code, type: 'CASHOUT', status: { in: ['HELD', 'PENDING'] } }, orderBy: { createdAt: 'desc' } });
    if (!tx || !tx.agentCode) return { ok: false, info: 'aucun retrait en attente chez cet agent' };
    const before = await this.prisma.notification.findFirst({ where: { target: 'FIELD_AGENT', targetId: tx.agentCode, txId: tx.id } });
    const n = await this.guardian.warnFieldAgent(tx.agentCode, tx.id, undefined, typeof args.message === 'string' && args.message.length > 20 ? args.message : undefined);
    const loggedWarn = await this.prisma.actionLog.findFirst({ where: { name: 'warn_field_agent', args: { contains: tx.id } } });
    if (!before || !loggedWarn) await this.record('warn_field_agent', { code: tx.agentCode, txId: tx.id }, m, `${tx.agentCode} prévenu : « Ne remettez pas l'argent »`, { code: tx.agentCode, txId: tx.id });
    return { ok: true, notificationId: n.id };
  }

  private async notifyVictims(args: any, m: ActMeta) {
    const t0 = Date.now() - 50;
    const logged = await this.prisma.actionLog.count({ where: { alertId: m.alertId ?? '', name: 'notify_victims' } });
    const all: any[] = await this.guardian.notifyVictims(args.customerIds ?? [], typeof args.message === 'string' && args.message.length > 20 ? args.message : undefined);
    const ids = all.filter((n) => new Date(n.createdAt).getTime() >= t0 || !logged); // une ligne de journal par alerte
    if (ids.length) await this.record('notify_victims', args, m, `${ids.length} victime(s) prévenue(s)`, null);
    return { ok: true, notified: ids };
  }

  private async ask(args: any, m: ActMeta) {
    const t0 = Date.now() - 50;
    const logged = await this.prisma.actionLog.count({ where: { alertId: m.alertId ?? '', name: 'ask_account_holders' } });
    const all: any[] = await this.guardian.askAccountHolders(args.customerIds ?? []);
    const ids = all.filter((n) => new Date(n.createdAt).getTime() >= t0 || !logged); // une ligne de journal par alerte
    if (ids.length) await this.record('ask_account_holders', args, m, `${ids.length} titulaire(s) interrogé(s)`, null);
    return { ok: true, asked: ids };
  }

  private async freeze(ids: string[], reason: string | undefined, name: string, args: any, m: ActMeta) {
    const targets = await this.prisma.customer.findMany({ where: { id: { in: ids }, status: 'ACTIVE' } });
    if (!targets.length) return { ok: true, info: 'comptes déjà gelés' };
    const tIds = targets.map((c) => c.id);
    await this.prisma.customer.updateMany({ where: { id: { in: tIds } }, data: { status: 'FROZEN' } });
    const open = await this.prisma.transaction.findMany({ where: { customerId: { in: tIds }, type: 'CASHOUT', status: { in: ['PENDING', 'HELD'] } } });
    for (const t of open) {
      await this.prisma.transaction.update({ where: { id: t.id }, data: { status: 'BLOCKED', resolvedAt: new Date() } });
      await this.emit({ type: 'TX_BLOCKED', actor: m.actor, summary: `Retrait de ${money(t.amount)} bloqué (compte gelé)`, payload: { txId: t.id } });
    }
    const who = targets.length === 1 ? `Compte de ${targets[0].name} gelé` : `${targets.length} comptes gelés`;
    await this.emit({ type: 'CLUSTER_FROZEN', actor: m.actor, summary: who, payload: { customerIds: tIds } });
    await this.record(name, args, m, `${who}${reason ? ` (${reason})` : ''}`, { customerIds: tIds, txIds: open.map((t) => t.id) });
    return { ok: true, frozen: tIds };
  }

  private async suspend(args: any, m: ActMeta) {
    const a = await this.prisma.fieldAgent.findUnique({ where: { code: args.code } });
    if (!a || a.status === 'SUSPENDED') return { ok: true, info: 'déjà suspendu' };
    await this.prisma.fieldAgent.update({ where: { code: args.code }, data: { status: 'SUSPENDED' } });
    await this.emit({ type: 'AGENT_FLOAT_SUSPENDED', actor: m.actor, summary: `Float de ${args.code} suspendu`, payload: { code: args.code } });
    await this.record('suspend_agent_float', args, m, `Float de ${args.code} suspendu`, { code: args.code });
    return { ok: true };
  }

  /** Trace d'un contrôle du Gardien (non annulable : le message est déjà parti). */
  note(alertId: string, name: string, args: any, summary: string) {
    return this.record(name, args, { alertId, level: 1, mode: 'AUTO', actor: 'BLUE' }, summary, null);
  }

  /** Action validée par la route de l'équipe (POST /alerts/:id/approve) : déjà exécutée par l'équipe, on la journalise pour pouvoir l'annuler. */
  async logExternal(alertId: string, name: string, args: any) {
    const m: ActMeta = { alertId, level: 3, mode: 'APPROVED', actor: 'HUMAN' };
    const pend = await this.prisma.pendingAction.findFirst({ where: { alertId, name, status: 'APPROVED' }, orderBy: { createdAt: 'desc' } });
    if (pend) { m.level = pend.level; m.playbookId = pend.playbookId; }
    if (name === 'freeze_cluster') {
      const ids: string[] = args.customerIds ?? [];
      const recent = await this.prisma.transaction.findMany({ where: { customerId: { in: ids }, status: 'BLOCKED', resolvedAt: { gte: new Date(Date.now() - 60_000) } } });
      return this.record(name, args, m, `${ids.length} comptes gelés`, { customerIds: ids, txIds: recent.map((t) => t.id) });
    }
    if (name === 'suspend_agent_float') return this.record(name, args, m, `Float de ${args.code} suspendu`, { code: args.code });
    if (name === 'activate_rule') return this.record(name, args, m, `Règle ${args.ruleId} activée`, { ruleId: args.ruleId, wasActive: false });
    return null;
  }

  // ------------------------------------------------------------------ annulation

  async rollback(id: string, note?: string) {
    const log = await this.prisma.actionLog.findUnique({ where: { id } });
    if (!log) throw new NotFoundException('action inconnue');
    if (log.status === 'ROLLED_BACK') throw new BadRequestException('déjà annulée');
    const undo = parse<any>(log.undo, null);
    if (!undo) throw new BadRequestException("cette action n'est pas annulable (message déjà envoyé)");
    let summary = '';
    switch (log.name) {
      case 'hold_transactions': {
        const txs = await this.prisma.transaction.findMany({ where: { id: { in: undo.txIds ?? [] }, status: 'HELD' } });
        for (const t of txs) await this.release(t.id);
        summary = `${txs.length} retrait(s) libéré(s)`;
        break;
      }
      case 'freeze_account':
      case 'freeze_cluster': {
        await this.prisma.customer.updateMany({ where: { id: { in: undo.customerIds ?? [] } }, data: { status: 'ACTIVE' } });
        // les retraits bloqués par le gel reviennent « en attente » : l'ingénieur décide ensuite de les libérer
        await this.prisma.transaction.updateMany({ where: { id: { in: undo.txIds ?? [] }, status: 'BLOCKED' }, data: { status: 'HELD', resolvedAt: null } });
        // l'action « mise en attente » correspondante redevient annulable
        summary = `${(undo.customerIds ?? []).length} compte(s) dégelé(s)`;
        break;
      }
      case 'suspend_agent_float':
        await this.prisma.fieldAgent.update({ where: { code: undo.code }, data: { status: 'ACTIVE' } });
        summary = `Float de ${undo.code} rétabli`;
        break;
      case 'warn_field_agent':
        await this.prisma.notification.create({ data: { target: 'FIELD_AGENT', targetId: undo.code, category: 'INFO', title: 'Terminal agent illicocash',
          message: 'MOKENGELI : fausse alerte, vous pouvez servir ce client normalement. Merci de votre vigilance.', txId: undo.txId } });
        summary = `${undo.code} informé : fausse alerte`;
        break;
      case 'activate_rule':
        if (!undo.wasActive) await this.prisma.rule.update({ where: { id: undo.ruleId }, data: { active: false } });
        summary = `Règle ${undo.ruleId} désactivée`;
        break;
      default: throw new BadRequestException('annulation non prévue');
    }
    await this.prisma.actionLog.update({ where: { id }, data: { status: 'ROLLED_BACK', rolledBackAt: new Date(), rollbackNote: note?.slice(0, 300) ?? null } });
    await this.emit({ type: 'ACTION_ROLLED_BACK', actor: 'HUMAN', summary: `Annulé par un ingénieur : ${summary}`, payload: { actionLogId: id, alertId: log.alertId, name: log.name } });
    return { ok: true, summary };
  }

  /** Libère un retrait en attente : le cash est remis. */
  private async release(txId: string) {
    const tx = await this.prisma.transaction.update({ where: { id: txId }, data: { status: 'COMPLETED', resolvedAt: new Date() } });
    await this.prisma.customer.update({ where: { id: tx.customerId }, data: { balance: { decrement: tx.amount } } });
    if (tx.agentCode) await this.prisma.fieldAgent.update({ where: { code: tx.agentCode }, data: { float: { decrement: tx.amount } } });
    await this.emit({ type: 'TX_COMPLETED', actor: 'HUMAN', summary: `Retrait de ${money(tx.amount)} libéré par un ingénieur`, payload: { txId } });
  }

  async list(alertId?: string) {
    const rows = await this.prisma.actionLog.findMany({ where: alertId ? { alertId } : {}, orderBy: { createdAt: 'desc' }, take: 200 });
    return rows.map((l) => ({ ...l, args: parse(l.args, {}), undo: undefined, reversible: !!l.undo && l.status === 'DONE', label: ACTION_LABELS[l.name] ?? l.name }));
  }
}
