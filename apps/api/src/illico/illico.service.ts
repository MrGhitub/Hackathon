import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { EventsService } from '../events/events.service';
import { RiskService } from '../risk/risk.service';
import { GuardianService } from '../guardian/guardian.service';
import { AlertsService } from '../alerts/alerts.service';
import { BlueService } from '../blue/blue.service';
import { GraphService } from '../graph/graph.service';
import { ShieldService } from './shield.service';
import { ActionsService } from '../actions/actions.service';
import { PlaybooksService } from '../policy/playbooks.service';
import { DEMO } from '../demo.config';
import { hoursAgo, money } from '../util';

export interface RunCtx { runId?: string; isFraud?: boolean }

@Injectable()
export class IllicoService {
  constructor(private prisma: PrismaService, private events: EventsService, private risk: RiskService, private guardian: GuardianService,
    private alerts: AlertsService, private blue: BlueService, private graph: GraphService, private shield: ShieldService,
    private actions: ActionsService, private playbooks: PlaybooksService) {}

  async createAccount(dto: { name: string; phone: string; deviceId: string; backdateHours?: number; role?: string; lang?: string }, ctx: RunCtx = {}) {
    if (!dto.name || !dto.phone || !dto.deviceId) throw new BadRequestException('name, phone et deviceId sont requis');
    const createdAt = dto.backdateHours ? hoursAgo(dto.backdateHours) : new Date();
    const c = await this.prisma.customer.create({
      data: { name: dto.name, phone: dto.phone, role: dto.role ?? 'CUSTOMER', lang: dto.lang ?? 'fr', createdAt,
        devices: { create: { deviceId: dto.deviceId, firstSeen: createdAt } } },
    });
    await this.events.emit({ type: 'ACCOUNT_CREATED', actor: ctx.isFraud ? 'RED' : 'SYSTEM', summary: `Compte ouvert : ${c.name} (${dto.deviceId})`,
      payload: { customerId: c.id, deviceId: dto.deviceId }, scenarioRunId: ctx.runId });
    await this.checkDevice(c.id, dto.deviceId, 'ouverture de compte');
    return c;
  }

  /** Re-lie un compte à un nouveau téléphone (après OTP + selfie) ; une seule session active par compte. */
  async rebind(dto: { customerId: string; deviceId: string; backdateHours?: number }, ctx: RunCtx = {}) {
    const c = await this.prisma.customer.findUnique({ where: { id: dto.customerId } });
    if (!c) throw new NotFoundException('client inconnu');
    const firstSeen = dto.backdateHours ? hoursAgo(dto.backdateHours) : new Date();
    await this.prisma.deviceLink.updateMany({ where: { customerId: c.id }, data: { active: false } });
    await this.prisma.deviceLink.upsert({
      where: { deviceId_customerId: { deviceId: dto.deviceId, customerId: c.id } },
      create: { deviceId: dto.deviceId, customerId: c.id, firstSeen, rebound: true },
      update: { active: true, rebound: true, firstSeen },
    });
    await this.events.emit({ type: 'DEVICE_REBOUND', actor: ctx.isFraud ? 'RED' : 'SYSTEM', summary: `${c.name} re-lié au téléphone ${dto.deviceId}`,
      payload: { customerId: c.id, deviceId: dto.deviceId }, scenarioRunId: ctx.runId });
    await this.checkDevice(c.id, dto.deviceId, 're-liaison');
    return { ok: true };
  }

  /** Empreinte d'appareil : un téléphone qui sert déjà à d'autres comptes, ou un émulateur, lève une alerte (niveau 2). */
  async checkDevice(customerId: string, deviceId: string, when: string) {
    if (!this.shield.enabled) return null;
    const others = await this.prisma.deviceLink.findMany({ where: { deviceId, NOT: { customerId } } });
    const emulator = DEMO.emulatorPattern.test(deviceId);
    if (!others.length && !emulator) return null;
    const c = await this.prisma.customer.findUnique({ where: { id: customerId } });
    const names = (await this.prisma.customer.findMany({ where: { id: { in: others.map((o) => o.customerId) } } })).map((x) => x.name);
    const reasons = [
      ...(others.length ? [{ ruleId: 'APPAREIL', label: `Téléphone ${deviceId} déjà utilisé par ${others.length} autre(s) compte(s) : ${names.join(', ')}`, weight: 0 }] : []),
      ...(emulator ? [{ ruleId: 'EMULATEUR', label: `Téléphone émulé (${deviceId}) : pas un vrai téléphone`, weight: 0 }] : []),
    ];
    await this.events.emit({ type: 'DEVICE_FLAGGED', actor: 'BLUE', summary: `Empreinte d'appareil (${when}) : ${c?.name} — ${reasons.map((r) => r.label).join(' ; ')}`, payload: { customerId, deviceId } });
    const alert = await this.alerts.raise('DEVICE', customerId, { score: 0, reasons }, [customerId, ...others.map((o) => o.customerId)],
      `Alerte N2 : téléphone suspect pour ${c?.name}`, 2);
    await this.alerts.setExplanation(alert.id, `${c?.name} utilise ${emulator ? 'un téléphone émulé' : `un téléphone déjà utilisé par ${names.join(', ')}`}. ` +
      `Une même personne qui pilote plusieurs comptes depuis un seul appareil, ou depuis un émulateur, est typique d'un réseau de mules. Vérifiez l'identité avant tout retrait important.`);
    return alert;
  }

  /**
   * Transfert. Gardien :
   *  - délai de sécurité : vers un nouveau bénéficiaire, au plus DEMO.newPayeeCapUsd sur 24 h (si activé) ;
   *  - arnaque sociale : un 1er gros transfert vers un inconnu juste après un appel demande confirmation « Est-ce une arnaque ? ».
   */
  async transfer(dto: { fromCustomerId: string; toPhone: string; amount: number; callEndedMinutesAgo?: number | null }, ctx: RunCtx = {}) {
    const amount = Number(dto.amount);
    if (!(amount > 0)) throw new BadRequestException('montant invalide');
    const from = await this.prisma.customer.findUnique({ where: { id: dto.fromCustomerId } });
    const to = await this.prisma.customer.findUnique({ where: { phone: dto.toPhone } });
    if (!from || !to) throw new NotFoundException('compte inconnu');
    if (from.id === to.id) throw new BadRequestException('même compte');
    const blocked = from.status === 'FROZEN' || to.status === 'FROZEN' || from.balance < amount;
    const guard = blocked ? null : await this.guardianCheck(from, to, amount, dto.callEndedMinutesAgo);
    const status = blocked || guard?.kind === 'CAP' ? 'BLOCKED' : guard?.kind === 'SCAM' ? 'PENDING' : 'COMPLETED';
    const tx = await this.prisma.transaction.create({
      data: { type: 'TRANSFER', customerId: from.id, toCustomerId: to.id, toPhone: to.phone, amount, status,
        isFraud: !!ctx.isFraud, scenarioRunId: ctx.runId, resolvedAt: status === 'PENDING' ? null : new Date() },
    });
    await this.events.emit({ type: 'TRANSFER_REQUESTED', actor: ctx.isFraud ? 'RED' : 'SYSTEM', summary: `${from.name} → ${to.name} : ${money(amount)}`,
      payload: { txId: tx.id, from: from.id, to: to.id, amount }, scenarioRunId: ctx.runId });
    if (blocked) {
      await this.events.emit({ type: 'TX_BLOCKED', actor: 'SYSTEM', summary: `Transfert refusé (${from.balance < amount ? 'solde insuffisant' : 'compte gelé'})`, payload: { txId: tx.id }, scenarioRunId: ctx.runId });
      return { status: 'BLOCKED', txId: tx.id, reason: from.balance < amount ? `solde insuffisant (${money(from.balance)})` : 'compte gelé' };
    }
    if (guard?.kind === 'CAP') {
      await this.guardian.coolingNotice(from.id, to, amount, guard.allowed);
      await this.events.emit({ type: 'TRANSFER_CAPPED', actor: 'GUARDIAN', summary: `Délai de sécurité : ${from.name} ne peut pas envoyer ${money(amount)} à un nouveau bénéficiaire (reste ${money(guard.allowed)} sur 24 h)`,
        payload: { txId: tx.id, allowed: guard.allowed }, scenarioRunId: ctx.runId });
      return { status: 'CAPPED', txId: tx.id, allowed: guard.allowed };
    }
    if (guard?.kind === 'SCAM') {
      const n = await this.guardian.scamCheck(from.id, tx.id, to, amount, guard.reputation, dto.callEndedMinutesAgo ?? 0);
      return { status: 'CONFIRM_REQUIRED', txId: tx.id, notificationId: n.id, reputation: guard.reputation };
    }
    await this.prisma.customer.update({ where: { id: from.id }, data: { balance: { decrement: amount } } });
    await this.prisma.customer.update({ where: { id: to.id }, data: { balance: { increment: amount } } });
    return { status: 'COMPLETED', txId: tx.id };
  }

  /** Contrôles du Gardien avant un transfert (hors Rouge : ils ne s'appliquent que si un appel est signalé, ou si le délai de sécurité est activé). */
  async guardianCheck(from: { id: string }, to: { id: string }, amount: number, callEndedMinutesAgo?: number | null):
    Promise<{ kind: 'CAP'; allowed: number } | { kind: 'SCAM'; reputation: any } | null> {
    const previous = await this.prisma.transaction.findMany({ where: { type: 'TRANSFER', customerId: from.id, toCustomerId: to.id, status: 'COMPLETED' } });
    const dayAgo = Date.now() - 24 * 3600_000;
    const knownBefore = previous.some((t) => t.createdAt.getTime() <= dayAgo);
    if (callEndedMinutesAgo != null && callEndedMinutesAgo <= DEMO.scamCallWindowMin && !previous.length) {
      const out = await this.prisma.transaction.findMany({ where: { customerId: from.id, status: 'COMPLETED', type: { in: ['TRANSFER', 'CASHOUT'] } } });
      const avg = out.length ? out.reduce((s, t) => s + t.amount, 0) / out.length : 0;
      if (amount >= Math.max(DEMO.scamMinAmount, DEMO.scamAvgMultiple * avg)) {
        const snap = await this.risk.snapshot();
        return { kind: 'SCAM', reputation: snap.recipientReputation(to.id, new Date()) };
      }
    }
    if (this.shield.cooling && !knownBefore) {
      const sent24 = previous.filter((t) => t.createdAt.getTime() > dayAgo).reduce((s, t) => s + t.amount, 0);
      if (sent24 + amount > DEMO.newPayeeCapUsd) return { kind: 'CAP', allowed: Math.max(0, DEMO.newPayeeCapUsd - sent24) };
    }
    return null;
  }

  /** Retrait chez un agent de terrain : le cœur de la démo (spec §7.4). */
  async cashout(code: string, dto: { customerId: string; amount: number }, ctx: RunCtx = {}) {
    const amount = Number(dto.amount);
    const agent = await this.prisma.fieldAgent.findUnique({ where: { code } });
    const c = await this.prisma.customer.findUnique({ where: { id: dto.customerId } });
    if (!agent || !c) throw new NotFoundException('agent ou client inconnu');
    if (!(amount > 0)) throw new BadRequestException('montant invalide');
    const tx = await this.prisma.transaction.create({
      data: { type: 'CASHOUT', customerId: c.id, agentCode: code, amount, status: 'PENDING', isFraud: !!ctx.isFraud, scenarioRunId: ctx.runId },
    });
    await this.events.emit({ type: 'CASHOUT_REQUESTED', actor: ctx.isFraud ? 'RED' : 'SYSTEM', summary: `${c.name} demande un retrait de ${money(amount)} chez ${code}`,
      payload: { txId: tx.id, code, customerId: c.id, amount }, scenarioRunId: ctx.runId });

    if (c.status === 'FROZEN' || agent.status === 'SUSPENDED' || c.balance < amount) {
      const why = c.status === 'FROZEN' ? 'compte gelé' : agent.status === 'SUSPENDED' ? `float de ${code} suspendu` : 'solde insuffisant';
      const res = await this.block(tx.id, why, ctx);
      const open = await this.alerts.openForCustomer(c.id);
      if (open) void this.blue.enqueue(() => this.blue.onClusterCashout(open.id, tx.id));
      return res;
    }
    if (!this.shield.enabled) return this.complete(tx.id, ctx);

    const risk = await this.risk.evaluate({ id: tx.id, customerId: c.id, agentCode: code, amount });
    await this.prisma.transaction.update({ where: { id: tx.id }, data: { riskScore: risk.score, reasons: JSON.stringify(risk.reasons) } });
    await this.events.emit({ type: 'RISK_EVALUATED', actor: 'SYSTEM', summary: `Score ${risk.score}/100 → ${risk.decision} (${risk.reasons.map((r) => r.ruleId).join(', ') || 'aucune règle'})`,
      payload: { txId: tx.id, ...risk }, scenarioRunId: ctx.runId });
    await this.updateAgentRisk(code);

    // politique : un playbook peut se déclencher même quand le score est bas (anomalie de comportement)
    const matched = await this.playbooks.match(risk.features);
    if (risk.decision === 'ALLOW' && !matched.length) return this.complete(tx.id, ctx);
    const holdIt = risk.decision !== 'ALLOW' || matched.some((p) => p.actions.includes('hold_transactions'));
    if (holdIt) {
      await this.prisma.transaction.update({ where: { id: tx.id }, data: { status: 'HELD' } });
      await this.events.emit({ type: 'TX_HELD', actor: 'SYSTEM', summary: `Retrait de ${money(amount)} de ${c.name} en attente (score ${risk.score})`, payload: { txId: tx.id }, scenarioRunId: ctx.runId });
    } else {
      await this.complete(tx.id, ctx);
    }
    const warn = (alertId?: string) => holdIt
      ? this.actions.execute('warn_field_agent', { txId: tx.id, code }, { alertId, level: 1, mode: 'AUTO', actor: 'BLUE' }) // le téléphone de l'agent vibre
      : Promise.resolve();
    const open = await this.alerts.openForCustomer(c.id);

    if (risk.decision === 'VERIFY' && !matched.length) {
      // VERIFY : vérification sur le téléphone de l'agent ; compte d'un réseau déjà signalé → rattaché à l'alerte
      await warn(open?.id);
      if (open) void this.blue.enqueue(() => this.blue.onClusterCashout(open.id, tx.id));
      return { status: 'HELD', txId: tx.id, risk };
    }
    if (open) {
      await warn(open.id);
      void this.blue.enqueue(() => this.blue.onClusterCashout(open.id, tx.id));
    } else {
      const cluster = await this.graph.clusterOf(c.id);
      if (cluster.length > 1)
        await this.events.emit({ type: 'CLUSTER_DETECTED', actor: 'SYSTEM', summary: `Réseau détecté : ${cluster.length} comptes liés`, payload: { customerIds: cluster, txId: tx.id }, scenarioRunId: ctx.runId });
      const severity = matched.length ? Math.max(...matched.map((p) => p.severity)) : DEMO.defaultSeverity;
      const reasons = [...risk.reasons, ...matched.map((p) => ({ ruleId: p.id, label: `Playbook : ${p.name}`, weight: 0 }))];
      const what = risk.decision === 'HOLD' ? `score ${risk.score}` : `anomalie de comportement, ${matched.map((p) => p.id).join(', ')}`;
      const alert = await this.alerts.raise('TRANSACTION', tx.id, { score: risk.score, reasons }, cluster,
        `Alerte N${severity} : retrait de ${money(amount)} de ${c.name} chez ${code} (${what})`, severity);
      await warn(alert.id);
      void this.blue.enqueue(() => this.blue.handle(alert.id));
    }
    return { status: holdIt ? 'HELD' : 'COMPLETED', txId: tx.id, risk };
  }

  private async complete(txId: string, ctx: RunCtx) {
    const tx = await this.prisma.transaction.update({ where: { id: txId }, data: { status: 'COMPLETED', resolvedAt: new Date() } });
    await this.prisma.customer.update({ where: { id: tx.customerId }, data: { balance: { decrement: tx.amount } } });
    if (tx.agentCode) await this.prisma.fieldAgent.update({ where: { code: tx.agentCode }, data: { float: { decrement: tx.amount } } });
    await this.events.emit({ type: 'TX_COMPLETED', actor: 'SYSTEM', summary: `Retrait de ${money(tx.amount)} payé en cash chez ${tx.agentCode}`, payload: { txId }, scenarioRunId: ctx.runId });
    return { status: 'COMPLETED', txId };
  }

  private async block(txId: string, why: string, ctx: RunCtx) {
    const tx = await this.prisma.transaction.update({ where: { id: txId }, data: { status: 'BLOCKED', resolvedAt: new Date() } });
    await this.events.emit({ type: 'TX_BLOCKED', actor: 'SYSTEM', summary: `Retrait de ${money(tx.amount)} refusé : ${why}`, payload: { txId }, scenarioRunId: ctx.runId });
    return { status: 'BLOCKED', txId };
  }

  /** Score de l'agent : M6 (+40) et +30 par paiement malgré une alerte. */
  async updateAgentRisk(code: string) {
    const snap = await this.risk.snapshot();
    const m6 = snap.agentRecentAccounts(code, new Date()) >= DEMO.agentRecentAccounts ? DEMO.agentRiskM6 : 0;
    const paid = await this.prisma.notification.count({ where: { target: 'FIELD_AGENT', targetId: code, answer: 'PAID_ANYWAY' } });
    const risk = Math.min(100, m6 + paid * DEMO.agentRiskPaidAnyway);
    await this.prisma.fieldAgent.update({ where: { code }, data: { risk } });
  }

  async reputation(phone: string) {
    const c = await this.prisma.customer.findUnique({ where: { phone } });
    if (!c) throw new NotFoundException('numéro inconnu');
    return { phone, name: c.name, ...(await this.risk.snapshot()).recipientReputation(c.id, new Date()) };
  }

  agents() { return this.prisma.fieldAgent.findMany({ orderBy: { code: 'asc' } }); }
}
