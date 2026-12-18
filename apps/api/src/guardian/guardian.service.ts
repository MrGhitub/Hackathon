import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { EventsService } from '../events/events.service';
import { AlertsService } from '../alerts/alerts.service';
import { CHOICES, TEMPLATES } from './templates';
import { DEMO } from '../demo.config';
import { ShieldService } from '../illico/shield.service';
import { HOUR, money } from '../util';

const clean = (s: string) => s.replace(/https?:\/\/\S+|www\.\S+/gi, '').slice(0, 400).trim();

@Injectable()
export class GuardianService {
  constructor(private prisma: PrismaService, private events: EventsService, private alerts: AlertsService, private shield: ShieldService) {}

  private async notify(data: { target: 'FIELD_AGENT' | 'CUSTOMER'; targetId: string; channel?: string; kind: string; title: string; message: string; txId?: string }, summary: string) {
    const n = await this.prisma.notification.create({ data });
    await this.events.emit({ type: 'GUARDIAN_NOTIFIED', actor: 'GUARDIAN', summary, payload: { notification: this.view(n) } });
    return n;
  }

  view(n: any) {
    return { ...n, choices: (CHOICES as any)[n.kind] ?? [] };
  }

  /** Message sur le téléphone de l'agent de terrain (une seule alerte par transaction). */
  async warnFieldAgent(code: string, txId: string, message?: string) {
    const existing = await this.prisma.notification.findFirst({ where: { target: 'FIELD_AGENT', targetId: code, txId } });
    if (existing) return existing;
    const tx = await this.prisma.transaction.findUnique({ where: { id: txId } });
    const c = tx && (await this.prisma.customer.findUnique({ where: { id: tx.customerId } }));
    const text = message ? clean(message) : TEMPLATES.fieldAgent(tx?.amount ?? 0, c?.name ?? 'ce client');
    return this.notify({ target: 'FIELD_AGENT', targetId: code, kind: 'FIELD_AGENT_WARNING', title: 'Terminal agent illicocash', message: text, txId },
      `Le téléphone de ${code} affiche « Ne remettez pas l'argent »`);
  }

  /** Prévient les victimes en amont du groupe, dans leur langue. */
  async notifyVictims(customerIds: string[], cluster: string[], message?: string) {
    const out = [];
    for (const vid of customerIds) {
      const v = await this.prisma.customer.findUnique({ where: { id: vid } });
      if (!v) continue;
      if (await this.prisma.notification.findFirst({ where: { targetId: vid, kind: 'VICTIM' } })) continue;
      const sent = await this.prisma.transaction.findMany({ where: { type: 'TRANSFER', customerId: vid, toCustomerId: { in: cluster }, status: 'COMPLETED' } });
      if (!sent.length) continue;
      const amount = sent.reduce((s, t) => s + t.amount, 0);
      const phones = [...new Set(sent.map((t) => t.toPhone ?? ''))].join(', ');
      const text = v.lang === 'ln' ? TEMPLATES.victim.ln(phones, amount) : message ? clean(message) : TEMPLATES.victim.fr(phones, amount);
      out.push(await this.notify({ target: 'CUSTOMER', targetId: vid, kind: 'VICTIM', title: 'illicocash', message: text },
        `${v.name} est prévenu(e) : ${money(amount)} envoyés à des comptes signalés`));
    }
    return out.map((n) => n.id);
  }

  /** Demande aux titulaires des comptes anciens s'ils ont prêté leur compte. Compte re-lié → SMS (l'app est sur le téléphone du fraudeur). */
  async askAccountHolders(customerIds: string[]) {
    const out = [];
    for (const id of customerIds) {
      const c = await this.prisma.customer.findUnique({ where: { id }, include: { devices: true } });
      if (!c) continue;
      if (await this.prisma.notification.findFirst({ where: { targetId: id, kind: { in: ['LENT_APP', 'LENT_SMS'] } } })) continue;
      const rebind = c.devices.filter((d) => d.rebound && d.active).sort((a, b) => b.firstSeen.getTime() - a.firstSeen.getTime())[0];
      if (rebind && Date.now() - rebind.firstSeen.getTime() < DEMO.recentRebindHours * HOUR) {
        const date = rebind.firstSeen.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        out.push(await this.notify({ target: 'CUSTOMER', targetId: id, channel: 'SMS', kind: 'LENT_SMS', title: `SMS au ${c.phone}`, message: TEMPLATES.lentSms(date) },
          `${c.name} est contacté(e) par SMS (compte re-lié à un autre téléphone)`));
      } else {
        const inflow = await this.prisma.transaction.aggregate({ _sum: { amount: true },
          where: { type: 'TRANSFER', toCustomerId: id, status: 'COMPLETED', createdAt: { gt: new Date(Date.now() - 24 * HOUR) } } });
        out.push(await this.notify({ target: 'CUSTOMER', targetId: id, kind: 'LENT_APP', title: 'illicocash', message: TEMPLATES.lentApp(inflow._sum.amount ?? 0) },
          `${c.name} reçoit une question dans l'app : a-t-il prêté son compte ?`));
      }
    }
    return out.map((n) => n.id);
  }

  /** Arnaque sociale : demande de confirmation sur le téléphone de l'expéditeur. */
  private async resolveScamCheck(n: { id: string; targetId: string; txId: string | null; channel: string; title: string }, answer: 'CANCEL_SCAM' | 'CONFIRM') {
    const tx = n.txId ? await this.prisma.transaction.findUnique({ where: { id: n.txId } }) : null;
    if (!tx || tx.status !== 'PENDING') return { ok: true, info: 'transfert déjà traité' };
    const [from, to] = await Promise.all([this.prisma.customer.findUnique({ where: { id: tx.customerId } }), this.prisma.customer.findUnique({ where: { id: tx.toCustomerId ?? '' } })]);
    if (answer === 'CANCEL_SCAM') {
      await this.prisma.transaction.update({ where: { id: tx.id }, data: { status: 'BLOCKED', resolvedAt: new Date() } });
      await this.notify({ target: 'CUSTOMER', targetId: tx.customerId, kind: 'PREVENTION', title: 'illicocash', message: TEMPLATES.scamCancelled }, `${from?.name} a annulé l'envoi : ${money(tx.amount)} protégés`);
      await this.events.emit({ type: 'CUSTOMER_RESPONDED', actor: 'HUMAN', summary: `${from?.name} annule : arnaque évitée (${money(tx.amount)})`, payload: { txId: tx.id, answer } });
      return { ok: true, status: 'CANCELLED', saved: tx.amount };
    }
    // confirmé : le délai de sécurité s'applique quand même
    const sent24 = (await this.prisma.transaction.findMany({ where: { type: 'TRANSFER', customerId: tx.customerId, toCustomerId: tx.toCustomerId, status: 'COMPLETED', createdAt: { gt: new Date(Date.now() - 24 * HOUR) } } }))
      .reduce((s, t) => s + t.amount, 0);
    if (this.shield.cooling && sent24 + tx.amount > DEMO.newPayeeCapUsd) {
      await this.prisma.transaction.update({ where: { id: tx.id }, data: { status: 'BLOCKED', resolvedAt: new Date() } });
      await this.coolingNotice(tx.customerId, { name: to?.name ?? '' }, tx.amount, Math.max(0, DEMO.newPayeeCapUsd - sent24));
      return { ok: true, status: 'CAPPED' };
    }
    if (!from || !to || from.balance < tx.amount || from.status === 'FROZEN' || to.status === 'FROZEN') {
      await this.prisma.transaction.update({ where: { id: tx.id }, data: { status: 'BLOCKED', resolvedAt: new Date() } });
      return { ok: true, status: 'BLOCKED' };
    }
    await this.prisma.transaction.update({ where: { id: tx.id }, data: { status: 'COMPLETED', resolvedAt: new Date() } });
    await this.prisma.customer.update({ where: { id: from.id }, data: { balance: { decrement: tx.amount } } });
    await this.prisma.customer.update({ where: { id: to.id }, data: { balance: { increment: tx.amount } } });
    await this.events.emit({ type: 'CUSTOMER_RESPONDED', actor: 'HUMAN', summary: `${from.name} confirme l'envoi de ${money(tx.amount)} à ${to.name}`, payload: { txId: tx.id, answer } });
    return { ok: true, status: 'COMPLETED' };
  }

  async scamCheck(customerId: string, txId: string, to: { name: string; phone: string }, amount: number, reputation: { score: number; reasons: { label: string }[] }, minutes: number) {
    const rep = reputation.score >= 40 ? ` Ce numéro est déjà signalé : ${reputation.reasons.map((r) => r.label).join(', ')}.` : '';
    const n = await this.notify({ target: 'CUSTOMER', targetId: customerId, kind: 'SCAM_CHECK', title: 'illicocash', message: TEMPLATES.scamCheck(amount, to.name, minutes, rep), txId },
      `Le Gardien demande « Est-ce une arnaque ? » avant d'envoyer ${money(amount)} à ${to.name} (réputation du bénéficiaire ${reputation.score}/100)`);
    await this.events.emit({ type: 'SCAM_CHECK_SENT', actor: 'GUARDIAN', summary: `Transfert de ${money(amount)} suspendu : confirmation demandée (appel récent, bénéficiaire inconnu)`, payload: { txId, customerId, reputation: reputation.score } });
    return n;
  }

  async coolingNotice(customerId: string, to: { name: string }, amount: number, allowed: number) {
    return this.notify({ target: 'CUSTOMER', targetId: customerId, kind: 'INFO', title: 'illicocash', message: TEMPLATES.cooling(amount, DEMO.newPayeeCapUsd, allowed) },
      `Délai de sécurité : envoi de ${money(amount)} vers ${to.name} plafonné`);
  }

  async list(target?: string, targetId?: string) {
    const rows = await this.prisma.notification.findMany({ where: { ...(target ? { target } : {}), ...(targetId ? { targetId } : {}) }, orderBy: { createdAt: 'asc' } });
    return rows.map((n) => this.view(n));
  }

  private async answer(notificationId: string, answer: string) {
    const n = await this.prisma.notification.findUnique({ where: { id: notificationId } });
    if (!n) throw new NotFoundException('notification inconnue');
    if (n.answer) throw new BadRequestException('déjà répondu');
    return this.prisma.notification.update({ where: { id: n.id }, data: { answer } });
  }

  async fieldAgentRespond(notificationId: string, answer: 'REFUSED' | 'PAID_ANYWAY') {
    if (!['REFUSED', 'PAID_ANYWAY'].includes(answer)) throw new BadRequestException('réponse invalide');
    const n = await this.answer(notificationId, answer);
    const code = n.targetId;
    if (answer === 'REFUSED') {
      await this.events.emit({ type: 'FIELD_AGENT_RESPONDED', actor: 'HUMAN', summary: `${code} a refusé le retrait : l'agent coopère`, payload: { code, answer, notificationId } });
      return { ok: true };
    }
    // payé malgré l'alerte : +30 au score de l'agent, nouvelle alerte AGENT (sans accusation automatique)
    const agent = await this.prisma.fieldAgent.update({ where: { code }, data: { risk: { increment: DEMO.agentRiskPaidAnyway } } });
    if (n.txId) {
      const tx = await this.prisma.transaction.findUnique({ where: { id: n.txId } });
      if (tx && tx.status !== 'COMPLETED') {
        await this.prisma.transaction.update({ where: { id: tx.id }, data: { status: 'COMPLETED', resolvedAt: new Date() } });
        await this.prisma.customer.update({ where: { id: tx.customerId }, data: { balance: { decrement: tx.amount } } });
        await this.events.emit({ type: 'TX_COMPLETED', actor: 'HUMAN', summary: `Cash remis malgré l'alerte : ${money(tx.amount)} chez ${code}`, payload: { txId: tx.id, code } });
      }
    }
    await this.events.emit({ type: 'FIELD_AGENT_RESPONDED', actor: 'HUMAN', summary: `${code} a payé malgré l'alerte : score de l'agent ${agent.risk}`, payload: { code, answer, notificationId, risk: agent.risk } });
    const alert = await this.alerts.raise('AGENT', code, { score: Math.min(100, agent.risk), reasons: [{ ruleId: 'GARDIEN', label: "Cash remis après l'alerte MOKENGELI", weight: DEMO.agentRiskPaidAnyway }] }, [],
      `Alerte N3 agent ${code} : cash remis malgré l'alerte`, 3);
    // niveau 3 : relayée directement aux ingénieurs
    await this.prisma.alert.update({ where: { id: alert.id }, data: { escalated: true } });
    await this.prisma.notification.create({ data: { target: 'ENGINEER', targetId: 'astreinte', kind: 'ESCALATION', title: 'Alerte niveau 3', message: `${code} a remis le cash malgré l'alerte` } });
    await this.events.emit({ type: 'ALERT_ESCALATED', actor: 'GUARDIAN', summary: `Alerte niveau 3 relayée aux ingénieurs : ${code} a payé malgré l'alerte`, payload: { alertId: alert.id } });
    await this.alerts.setExplanation(alert.id, `${code} a remis le cash après l'alerte MOKENGELI. Ce n'est pas une preuve de complicité : l'agent a pu être pressé ou trompé. Vérifiez avec lui avant toute sanction.`);
    await this.alerts.createPending(alert.id, 'suspend_agent_float', { code, reason: "Cash remis après l'alerte" }, "L'agent a payé malgré l'alerte du Gardien");
    return { ok: true, alertId: alert.id };
  }

  async customerRespond(notificationId: string, answer: 'SCAMMED' | 'LEGIT' | 'LENT' | 'NOT_RECOGNIZED' | 'CANCEL_SCAM' | 'CONFIRM') {
    if (!['SCAMMED', 'LEGIT', 'LENT', 'NOT_RECOGNIZED', 'CANCEL_SCAM', 'CONFIRM'].includes(answer)) throw new BadRequestException('réponse invalide');
    const n = await this.answer(notificationId, answer);
    if (answer === 'CANCEL_SCAM' || answer === 'CONFIRM') return this.resolveScamCheck(n, answer);
    const c = await this.prisma.customer.findUnique({ where: { id: n.targetId } });
    const name = c?.name ?? n.targetId;
    let summary = '';
    const payload: Record<string, any> = { customerId: n.targetId, answer, notificationId };
    if (answer === 'SCAMMED') {
      // montant « récupérable » : argent envoyé à des comptes dont les fonds sont encore gelés
      const sent = await this.prisma.transaction.findMany({ where: { type: 'TRANSFER', customerId: n.targetId, status: 'COMPLETED' } });
      const frozen = new Set((await this.prisma.customer.findMany({ where: { status: 'FROZEN' }, select: { id: true } })).map((x) => x.id));
      payload.recoverable = sent.filter((t) => t.toCustomerId && frozen.has(t.toCustomerId)).reduce((s, t) => s + t.amount, 0);
      summary = `${name} confirme l'arnaque : dossier enrichi, ${money(payload.recoverable)} récupérables`;
    } else if (answer === 'LEGIT') {
      summary = `${name} indique une opération normale`;
    } else if (answer === 'LENT') {
      summary = `${name} reconnaît avoir prêté son compte : compte toujours gelé, témoignage au dossier`;
      await this.notify({ target: 'CUSTOMER', targetId: n.targetId, channel: n.channel, kind: 'PREVENTION', title: n.title, message: TEMPLATES.prevention }, `Message de prévention envoyé à ${name}`);
    } else {
      summary = `${name} ne reconnaît pas l'opération : requalifié en piratage, traité comme victime`;
      payload.requalified = 'ACCOUNT_TAKEOVER';
      await this.notify({ target: 'CUSTOMER', targetId: n.targetId, channel: n.channel, kind: 'INFO', title: n.title, message: TEMPLATES.hacked }, `${name} est orienté(e) vers une agence`);
    }
    await this.events.emit({ type: 'CUSTOMER_RESPONDED', actor: 'HUMAN', summary, payload });
    return { ok: true, ...payload };
  }
}
