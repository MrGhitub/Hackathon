// Protections Bleu/Vert ajoutées autour du backend de l'équipe (sans modifier IllicoService) :
//  - empreinte d'appareil : à chaque ACCOUNT_CREATED / DEVICE_REBOUND, un téléphone partagé ou émulé lève une alerte niveau 2 ;
//  - réputation d'un bénéficiaire (0 = sain, 100 = mule probable), visible avant d'envoyer ;
//  - transfert protégé : « Est-ce une arnaque ? » juste après un appel, et délai de sécurité 24 h vers un nouveau bénéficiaire.
//    Quand le Gardien laisse passer, c'est IllicoService.transfer de l'équipe qui exécute le transfert.
import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { Subscription } from 'rxjs';
import { EventsService } from '../events/events.service';
import { RuntimeConfigService } from '../events/runtime-config.service';
import { GuardianService } from '../guardian/guardian.service';
import { IllicoService } from '../illico/illico.service';
import { PrismaService } from '../prisma/prisma.service';
import { ActionsService } from './actions.service';
import { BvAlertsService } from './bv-alerts.service';
import { DEMO, TEMPLATES } from './config';
import { SnapshotService } from './snapshot.service';
import { emit, HOUR, money } from './util';

export interface RunCtx { isFraud?: boolean; runId?: string }

@Injectable()
export class ProtectionService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Protections');
  private sub?: Subscription;
  private queue: Promise<unknown> = Promise.resolve();
  /** délai de sécurité 24 h (plafond vers un nouveau bénéficiaire), activable depuis la console */
  cooling = DEMO.coolingDefault;

  constructor(private prisma: PrismaService, private events: EventsService, private config: RuntimeConfigService, private alerts: BvAlertsService,
    private guardian: GuardianService, private illico: IllicoService, private snap: SnapshotService,
    private actions: ActionsService) {}

  onModuleInit() {
    this.sub = this.events.asObservable().subscribe((e) => {
      const p: any = e.payload ?? {};
      if ((e.type === 'ACCOUNT_CREATED' || e.type === 'DEVICE_REBOUND') && p.customerId && p.deviceId) {
        const when = e.type === 'ACCOUNT_CREATED' ? 'ouverture de compte' : 're-liaison';
        this.queue = this.queue.then(() => this.checkDevice(p.customerId, p.deviceId, when, e.scenarioRunId)).catch((err) => this.log.warn(err?.message ?? err));
      }
    });
  }
  onModuleDestroy() { this.sub?.unsubscribe(); }
  idle() { return this.queue; }

  /** Empreinte d'appareil : un téléphone qui sert déjà à d'autres comptes, ou un émulateur, lève une alerte (niveau 2). */
  async checkDevice(customerId: string, deviceId: string, when: string, runId?: string) {
    if (!this.config.shieldEnabled) return null;
    const others = await this.prisma.deviceLink.findMany({ where: { deviceId, NOT: { customerId } } });
    const emulator = DEMO.emulatorPattern.test(deviceId);
    if (!others.length && !emulator) return null;
    const c = await this.prisma.customer.findUnique({ where: { id: customerId } });
    const names = (await this.prisma.customer.findMany({ where: { id: { in: others.map((o) => o.customerId) } } })).map((x) => x.name);
    const reasons = [
      ...(others.length ? [{ ruleId: 'APPAREIL', label: `Téléphone ${deviceId} déjà utilisé par ${others.length} autre(s) compte(s) : ${names.join(', ')}`, weight: 0 }] : []),
      ...(emulator ? [{ ruleId: 'EMULATEUR', label: `Téléphone émulé (${deviceId}) : pas un vrai téléphone`, weight: 0 }] : []),
    ];
    await emit(this.events, { type: 'DEVICE_FLAGGED', actor: 'BLUE', scenarioRunId: runId,
      summary: `Empreinte d'appareil (${when}) : ${c?.name} — ${reasons.map((r) => r.label).join(' ; ')}`, payload: { customerId, deviceId } });
    // une seule alerte ouverte par téléphone : les comptes suivants rejoignent la même
    const open = (await this.prisma.alert.findMany({ where: { entityType: 'DEVICE', status: 'OPEN' } }))
      .find((a) => (JSON.parse(a.reasons || '[]') as any[]).some((r) => String(r.label).includes(deviceId)));
    const ids = [customerId, ...others.map((o) => o.customerId)];
    if (open) {
      const set = new Set([...(JSON.parse(open.clusterIds || '[]') as string[]), ...ids]);
      await this.prisma.alert.update({ where: { id: open.id }, data: { clusterIds: JSON.stringify([...set]), reasons: JSON.stringify(reasons) } });
      await this.freezeLater(open.id, [...set], deviceId, emulator);
      return open;
    }
    const alert = await this.alerts.raise('DEVICE', customerId, { score: 0, reasons }, ids, `Alerte N${emulator ? 1 : 2} : téléphone suspect pour ${c?.name}`, emulator ? 1 : 2);
    await this.alerts.setExplanation(alert.id, `${c?.name} utilise ${emulator ? 'un téléphone émulé' : `un téléphone déjà utilisé par ${names.join(', ')}`}. ` +
      `Une même personne qui pilote plusieurs comptes depuis un seul appareil, ou depuis un émulateur, est typique d'un réseau de mules. Vérifiez l'identité avant tout retrait important.`);
    await this.freezeLater(alert.id, ids, deviceId, emulator);
    return alert;
  }

  /** Émulateur (pas un vrai téléphone) : gel immédiat, annulable (niveau 1).
   *  Vrai téléphone partagé : gel seul à l'échéance du niveau 2, sauf décision d'un ingénieur. */
  private async freezeLater(alertId: string, ids: string[], deviceId: string, emulator: boolean) {
    const level = emulator ? 1 : 2;
    await this.prisma.alert.update({ where: { id: alertId }, data: { severity: level } });
    return this.actions.perform(alertId, 'freeze_cluster', { customerIds: ids, reason: `Comptes pilotés depuis le téléphone ${deviceId}` },
      { level, rationale: `Empreinte d'appareil : ${ids.length} compte(s) sur ${deviceId} (niveau ${level})` });
  }

  /** Réputation d'un numéro bénéficiaire. */
  async reputation(phone: string) {
    const c = await this.prisma.customer.findUnique({ where: { phone } });
    if (!c) throw new NotFoundException('numéro inconnu');
    return { phone, name: c.name, ...(await this.snap.snapshot()).recipientReputation(c.id, new Date()) };
  }

  /** Transfert protégé par le Gardien. Sinon, transfert normal de l'équipe. */
  async transfer(dto: { fromCustomerId: string; toPhone: string; amount: number; callEndedMinutesAgo?: number | null }, ctx: RunCtx = {}) {
    const amount = Number(dto.amount);
    if (!(amount > 0)) throw new BadRequestException('montant invalide');
    const from = await this.prisma.customer.findUnique({ where: { id: dto.fromCustomerId } });
    const to = await this.prisma.customer.findUnique({ where: { phone: dto.toPhone } });
    if (!from || !to) throw new NotFoundException('compte inconnu');
    if (from.id === to.id) throw new BadRequestException('même compte');
    if (from.status !== 'FROZEN' && to.status !== 'FROZEN' && from.balance < amount) {
      return { status: 'BLOCKED', txId: '', reason: `solde insuffisant (${money(from.balance)})` };
    }
    const guard = from.status === 'FROZEN' || to.status === 'FROZEN' ? null : await this.guardianCheck(from, to, amount, dto.callEndedMinutesAgo);
    if (guard?.kind === 'CAP') {
      const tx = await this.prisma.transaction.create({ data: { type: 'TRANSFER', customerId: from.id, toCustomerId: to.id, toPhone: to.phone, amount, status: 'BLOCKED',
        isFraud: !!ctx.isFraud, scenarioRunId: ctx.runId, resolvedAt: new Date() } });
      await this.coolingNotice(from.id, to, amount, guard.allowed);
      await this.incident('CAP', from, to, amount, `Plafond 24 h : ${from.name} ne peut pas envoyer ${money(amount)} à ${to.name}, nouveau bénéficiaire (reste ${money(guard.allowed)})`);
      await emit(this.events, { type: 'TRANSFER_CAPPED', actor: 'GUARDIAN', scenarioRunId: ctx.runId,
        summary: `Délai de sécurité : ${from.name} ne peut pas envoyer ${money(amount)} à un nouveau bénéficiaire (reste ${money(guard.allowed)} sur 24 h)`,
        payload: { txId: tx.id, allowed: guard.allowed, from: from.id, to: to.id, amount } });
      return { status: 'CAPPED', txId: tx.id, allowed: guard.allowed };
    }
    if (guard?.kind === 'SCAM') {
      const tx = await this.prisma.transaction.create({ data: { type: 'TRANSFER', customerId: from.id, toCustomerId: to.id, toPhone: to.phone, amount, status: 'PENDING',
        isFraud: !!ctx.isFraud, scenarioRunId: ctx.runId } });
      const n = await this.scamCheck(from.id, tx.id, to, amount, guard.reputation, guard.reason === 'CALL' ? dto.callEndedMinutesAgo ?? 0 : null, ctx.runId);
      await this.incident(guard.reason, from, to, amount, guard.reason === 'CALL'
        ? `${from.name} veut envoyer ${money(amount)} à ${to.name} juste après un appel : « Est-ce une arnaque ? » envoyé`
        : `${from.name} veut envoyer ${money(amount)} à ${to.name}, bénéficiaire signalé (réputation ${guard.reputation.score}/100) : « Est-ce une arnaque ? » envoyé`, guard.reputation);
      return { status: 'CONFIRM_REQUIRED', txId: tx.id, notificationId: n.id, reputation: guard.reputation };
    }
    // aucune protection déclenchée : le transfert est celui du backend de l'équipe (BLOCKED si un compte est gelé)
    const tx = await this.illico.transfer({ fromCustomerId: from.id, toPhone: to.phone, amount }, ctx);
    return { status: tx.status, txId: tx.id, ...(tx.status === 'BLOCKED' ? { reason: 'compte gelé' } : {}) };
  }

  /** Contrôles du Gardien avant un transfert (bouclier ON) :
   *  - 1er envoi important vers un inconnu juste après un appel → « Est-ce une arnaque ? » ;
   *  - bénéficiaire à la réputation de mule probable (≥ 60/100), jamais payé avant → même confirmation ;
   *  - délai de sécurité (si activé) : au plus 100 $ en 24 h vers l'ENSEMBLE des nouveaux bénéficiaires
   *    (un plafond par bénéficiaire se contournerait en dispersant l'argent sur plusieurs mules). */
  async guardianCheck(from: { id: string }, to: { id: string }, amount: number, callEndedMinutesAgo?: number | null):
    Promise<{ kind: 'CAP'; allowed: number } | { kind: 'SCAM'; reputation: any; reason: 'CALL' | 'REPUTATION' } | null> {
    if (!this.config.shieldEnabled) return null;
    const mine = await this.prisma.transaction.findMany({ where: { type: 'TRANSFER', customerId: from.id, status: 'COMPLETED' } });
    const previous = mine.filter((t) => t.toCustomerId === to.id);
    const dayAgo = Date.now() - 24 * HOUR;
    const knownBefore = previous.some((t) => t.createdAt.getTime() <= dayAgo);
    if (!previous.length) {
      const snap = await this.snap.snapshot();
      const reputation = snap.recipientReputation(to.id, new Date());
      if (callEndedMinutesAgo != null && callEndedMinutesAgo <= DEMO.scamCallWindowMin) {
        const out = await this.prisma.transaction.findMany({ where: { customerId: from.id, status: 'COMPLETED', type: { in: ['TRANSFER', 'CASHOUT'] } } });
        const avg = out.length ? out.reduce((s, t) => s + t.amount, 0) / out.length : 0;
        if (amount >= Math.max(DEMO.scamMinAmount, DEMO.scamAvgMultiple * avg)) return { kind: 'SCAM', reputation, reason: 'CALL' };
      }
      if (reputation.score >= DEMO.muleReputation) return { kind: 'SCAM', reputation, reason: 'REPUTATION' };
    }
    if (this.cooling && !knownBefore) {
      // bénéficiaires « connus » = payés il y a plus de 24 h ; tout le reste compte dans le plafond
      const known = new Set(mine.filter((t) => t.createdAt.getTime() <= dayAgo).map((t) => t.toCustomerId));
      const sent24 = mine.filter((t) => t.createdAt.getTime() > dayAgo && !known.has(t.toCustomerId)).reduce((s, t) => s + t.amount, 0);
      if (sent24 + amount > DEMO.newPayeeCapUsd) return { kind: 'CAP', allowed: Math.max(0, DEMO.newPayeeCapUsd - sent24) };
    }
    return null;
  }

  /** Un contrôle du Gardien devient un incident visible dans la console : un par bénéficiaire (arnaque, mule signalée) ou par expéditeur (plafond). */
  private async incident(kind: 'CALL' | 'REPUTATION' | 'CAP', from: { id: string; name: string }, to: { id: string; name: string }, amount: number, line: string,
    reputation?: { score: number }) {
    const key = kind === 'CAP' ? from.id : to.id;
    const ruleId = kind === 'CALL' ? 'GARDIEN_APPEL' : kind === 'REPUTATION' ? 'GARDIEN_REPUTATION' : 'GARDIEN_PLAFOND';
    const label = kind === 'CALL' ? 'Envoi important vers un inconnu juste après un appel' : kind === 'REPUTATION' ? 'Bénéficiaire à la réputation de mule probable'
      : 'Plafond 24 h vers les nouveaux bénéficiaires dépassé';
    const ids = [to.id, from.id];
    const open = await this.prisma.alert.findFirst({ where: { entityType: 'GUARDIAN', entityId: key, status: 'OPEN' } });
    let alertId: string;
    if (open) {
      const cl = new Set([...(JSON.parse(open.clusterIds || '[]') as string[]), ...ids]);
      const reasons = JSON.parse(open.reasons || '[]') as any[];
      if (!reasons.some((r) => r.ruleId === ruleId)) reasons.push({ ruleId, label, weight: 0 });
      await this.prisma.alert.update({ where: { id: open.id }, data: { clusterIds: JSON.stringify([...cl]), reasons: JSON.stringify(reasons), score: Math.max(open.score, reputation?.score ?? 0) } });
      alertId = open.id;
    } else {
      const title = kind === 'CAP' ? `Compte de ${from.name} : envois vers de nouveaux bénéficiaires plafonnés` : `Arnaque probable vers ${to.name}`;
      const a = await this.alerts.raise('GUARDIAN', key, { score: reputation?.score ?? 0, reasons: [{ ruleId, label, weight: 0 }] }, ids, `Gardien : ${title}`, 1);
      await this.alerts.setExplanation(a.id, kind === 'CAP'
        ? `Le Gardien limite à ${money(DEMO.newPayeeCapUsd)} sur 24 h l'argent envoyé à des bénéficiaires jamais payés avant. ${from.name} a essayé de dépasser ce plafond : typique d'un compte volé qu'on vide vers des mules.`
        : `Le Gardien a suspendu l'envoi et demandé à la victime « Est-ce une arnaque ? ». Rien ne part tant qu'elle ne confirme pas. ${kind === 'REPUTATION' ? `${to.name} a déjà reçu de l'argent de plusieurs inconnus aujourd'hui.` : 'Un faux agent au téléphone presse souvent la victime d’envoyer tout de suite.'}`);
      alertId = a.id;
    }
    await this.actions.note(alertId, kind === 'CAP' ? 'cooling_cap' : 'scam_check', { from: from.id, to: to.id, amount }, line);
  }

  private async answerNote(recipientId: string | null, line: string) {
    if (!recipientId) return;
    const a = await this.prisma.alert.findFirst({ where: { entityType: 'GUARDIAN', entityId: recipientId }, orderBy: { createdAt: 'desc' } });
    if (a) await this.actions.note(a.id, 'scam_answer', {}, line);
  }

  /** Plafond 24 h seul (après une confirmation « je connais cette personne »). */
  private async capCheck(fromId: string, toId: string, amount: number) {
    const mine = await this.prisma.transaction.findMany({ where: { type: 'TRANSFER', customerId: fromId, status: 'COMPLETED' } });
    const dayAgo = Date.now() - 24 * HOUR;
    const known = new Set(mine.filter((t) => t.createdAt.getTime() <= dayAgo).map((t) => t.toCustomerId));
    if (known.has(toId)) return null;
    const sent24 = mine.filter((t) => t.createdAt.getTime() > dayAgo && !known.has(t.toCustomerId)).reduce((s, t) => s + t.amount, 0);
    return sent24 + amount > DEMO.newPayeeCapUsd ? { allowed: Math.max(0, DEMO.newPayeeCapUsd - sent24) } : null;
  }

  private async notify(n: { targetId: string; category: string; message: string; txId?: string; title?: string }, summary: string, runId?: string) {
    const row = await this.prisma.notification.create({ data: { target: 'CUSTOMER', targetId: n.targetId, channel: 'APP', category: n.category,
      title: n.title ?? 'illicocash', message: n.message, txId: n.txId ?? null } });
    await emit(this.events, { type: 'GUARDIAN_NOTIFIED', actor: 'GUARDIAN', summary, scenarioRunId: runId,
      payload: { notificationId: row.id, target: 'CUSTOMER', targetId: n.targetId, category: n.category, message: n.message, txId: n.txId } });
    return row;
  }

  async scamCheck(customerId: string, txId: string, to: { name: string }, amount: number, reputation: { score: number; reasons: { label: string }[] }, minutes: number | null, runId?: string) {
    const rep = reputation.score >= 40 ? ` Ce numéro est déjà signalé : ${reputation.reasons.map((r) => r.label).join(', ')}.` : '';
    const message = minutes == null
      ? `⚠️ Est-ce une arnaque ? Vous envoyez ${money(amount)} à ${to.name}, un numéro à qui vous n'avez jamais rien envoyé.${rep} Rawbank ne vous demandera jamais d'envoyer de l'argent à un inconnu.`
      : TEMPLATES.scamCheck(amount, to.name, minutes, rep);
    const n = await this.notify({ targetId: customerId, category: 'SCAM_CHECK', message, txId },
      `Le Gardien demande « Est-ce une arnaque ? » avant d'envoyer ${money(amount)} à ${to.name} (réputation du bénéficiaire ${reputation.score}/100)`, runId);
    await emit(this.events, { type: 'SCAM_CHECK_SENT', actor: 'GUARDIAN', scenarioRunId: runId,
      summary: `Transfert de ${money(amount)} suspendu : confirmation demandée (${minutes == null ? `bénéficiaire signalé, réputation ${reputation.score}/100` : 'appel récent, bénéficiaire inconnu'})`, payload: { txId, customerId, reputation: reputation.score } });
    return n;
  }

  coolingNotice(customerId: string, to: { name: string }, amount: number, allowed: number) {
    return this.notify({ targetId: customerId, category: 'INFO', message: TEMPLATES.cooling(amount, DEMO.newPayeeCapUsd, allowed) },
      `Délai de sécurité : envoi de ${money(amount)} vers ${to.name} plafonné`);
  }

  /** Réponse du client à « Est-ce une arnaque ? ». */
  async resolveScamCheck(notificationId: string, answer: 'CANCEL_SCAM' | 'CONFIRM') {
    const n = await this.prisma.notification.findUnique({ where: { id: notificationId } });
    if (!n) throw new NotFoundException('notification inconnue');
    if (n.answer) throw new BadRequestException('déjà répondu');
    await this.prisma.notification.update({ where: { id: n.id }, data: { answer } });
    const tx = n.txId ? await this.prisma.transaction.findUnique({ where: { id: n.txId } }) : null;
    if (!tx || tx.status !== 'PENDING') return { ok: true, info: 'transfert déjà traité' };
    const [from, to] = await Promise.all([this.prisma.customer.findUnique({ where: { id: tx.customerId } }), this.prisma.customer.findUnique({ where: { id: tx.toCustomerId ?? '' } })]);
    if (answer === 'CANCEL_SCAM') {
      await this.prisma.transaction.update({ where: { id: tx.id }, data: { status: 'BLOCKED', resolvedAt: new Date() } });
      await this.notify({ targetId: tx.customerId, category: 'PREVENTION', message: TEMPLATES.scamCancelled }, `${from?.name} a annulé l'envoi : ${money(tx.amount)} protégés`);
      await this.answerNote(tx.toCustomerId, `${from?.name} annule l'envoi : ${money(tx.amount)} protégés`);
      await emit(this.events, { type: 'CUSTOMER_RESPONDED', actor: 'HUMAN', summary: `${from?.name} annule : arnaque évitée (${money(tx.amount)})`, payload: { txId: tx.id, answer, saved: tx.amount } });
      return { ok: true, status: 'CANCELLED', saved: tx.amount };
    }
    // confirmé : le délai de sécurité s'applique quand même, puis le transfert passe par le backend de l'équipe
    const cap = this.cooling && from && to ? await this.capCheck(from.id, to.id, tx.amount) : null;
    if (cap) {
      await this.prisma.transaction.update({ where: { id: tx.id }, data: { status: 'BLOCKED', resolvedAt: new Date() } });
      await this.coolingNotice(tx.customerId, { name: to?.name ?? '' }, tx.amount, cap.allowed);
      return { ok: true, status: 'CAPPED' };
    }
    await this.prisma.transaction.delete({ where: { id: tx.id } });
    if (!from || !to || from.balance < tx.amount) return { ok: true, status: 'BLOCKED' };
    await this.answerNote(to.id, `${from.name} confirme malgré l'avertissement : ${money(tx.amount)} envoyés à ${to.name}`);
    const done = await this.illico.transfer({ fromCustomerId: from.id, toPhone: to.phone, amount: tx.amount }, { isFraud: tx.isFraud, runId: tx.scenarioRunId ?? undefined });
    await emit(this.events, { type: 'CUSTOMER_RESPONDED', actor: 'HUMAN', summary: `${from.name} confirme l'envoi de ${money(tx.amount)} à ${to.name}`, payload: { txId: done.id, answer } });
    return { ok: true, status: done.status };
  }
}
