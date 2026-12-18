import { Injectable } from '@nestjs/common';
import { CustomerAnswer, FieldAgentAnswer, RiskResult } from '@mokengeli/shared';
import { EventsService } from '../events/events.service';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class GuardianService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
  ) {}

  async warnFieldAgent(code: string, txId: string, _risk?: RiskResult, customMessage?: string) {
    const existing = await this.prisma.notification.findFirst({
      where: { target: 'FIELD_AGENT', targetId: code, txId },
    });
    if (existing) return existing;

    const tx = await this.prisma.transaction.findUnique({ where: { id: txId } });
    const customer = tx ? await this.prisma.customer.findUnique({ where: { id: tx.customerId } }) : null;

    const amount = tx?.amount ?? 0;
    const name = customer?.name ?? 'Client';
    const message =
      customMessage ??
      `⚠️ MOKENGELI : retrait de ${amount} $ pour ${name} SUSPENDU. Ne remettez pas l'argent. Demandez une pièce d'identité et contactez le support.`;

    const notif = await this.prisma.notification.create({
      data: {
        target: 'FIELD_AGENT',
        targetId: code,
        channel: 'APP',
        category: 'FIELD_AGENT_WARN',
        message,
        txId,
      },
    });

    await this.events.emit({
      type: 'GUARDIAN_NOTIFIED',
      actor: 'GUARDIAN',
      summary: `Agent ${code} prévenu : retrait de ${amount} $ (${name}) suspendu`,
      payload: {
        notificationId: notif.id,
        target: 'FIELD_AGENT',
        targetId: code,
        channel: 'APP',
        category: 'FIELD_AGENT_WARN',
        txId,
        message,
        choices: [
          { value: 'REFUSED', label: "J'ai refusé le retrait" },
          { value: 'PAID_ANYWAY', label: "J'ai déjà payé" },
        ],
      },
    });

    return notif;
  }

  async notifyVictims(customerIds: string[], customMessage?: string) {
    const notifications = [];
    for (const customerId of customerIds) {
      const customer = await this.prisma.customer.findUnique({ where: { id: customerId } });
      if (!customer) continue;

      const existing = await this.prisma.notification.findFirst({
        where: { target: 'CUSTOMER', targetId: customerId, category: 'VICTIM_WARN' },
      });
      if (existing) {
        notifications.push(existing);
        continue;
      }

      const lastTransfer = await this.prisma.transaction.findFirst({
        where: { type: 'TRANSFER', customerId },
        orderBy: { createdAt: 'desc' },
      });
      const toPhone = lastTransfer?.toPhone ?? '+243891000000';
      const amount = lastTransfer?.amount ?? 0;

      const message =
        customMessage ??
        (customer.lang === 'ln'
          ? `MOKENGELI illicocash : nimero ${toPhone} oyo otindelaki ${amount} $ ezali na likama ya moyibi. Bato moko balobaki na yo ete ozwi mbongo to bazali ba agent ya Rawbank ?`
          : `MOKENGELI illicocash : le numéro ${toPhone} à qui vous avez envoyé ${amount} $ est signalé comme frauduleux. Avez-vous été contacté par quelqu'un qui vous promettait un gain ou se présentait comme agent Rawbank ?`);

      const notif = await this.prisma.notification.create({
        data: {
          target: 'CUSTOMER',
          targetId: customerId,
          channel: 'APP',
          category: 'VICTIM_WARN',
          message,
          txId: lastTransfer?.id ?? null,
        },
      });

      await this.events.emit({
        type: 'GUARDIAN_NOTIFIED',
        actor: 'GUARDIAN',
        summary: `Victime ${customer.name} (${customer.lang.toUpperCase()}) prévenue`,
        payload: {
          notificationId: notif.id,
          target: 'CUSTOMER',
          targetId: customerId,
          customerName: customer.name,
          lang: customer.lang,
          channel: 'APP',
          category: 'VICTIM_WARN',
          message,
          choices: [
            { value: 'SCAMMED', label: "Oui, on m'a arnaqué" },
            { value: 'LEGIT', label: "Non, c'est une opération normale" },
          ],
        },
      });

      notifications.push(notif);
    }
    return notifications;
  }

  async askAccountHolders(customerIds: string[]) {
    const notifications = [];
    for (const customerId of customerIds) {
      const customer = await this.prisma.customer.findUnique({
        where: { id: customerId },
        include: { devices: { orderBy: { firstSeen: 'asc' } } },
      });
      if (!customer) continue;

      const existing = await this.prisma.notification.findFirst({
        where: { target: 'CUSTOMER', targetId: customerId, category: { in: ['ACCOUNT_HOLDER', 'ACCOUNT_HOLDER_SMS'] } },
      });
      if (existing) {
        notifications.push(existing);
        continue;
      }

      const isRebound = customer.devices.length > 1;
      const activeDevice = customer.devices.find((d) => d.active);
      const dayAgo = new Date(Date.now() - 24 * 3600 * 1000);
      const inflows = await this.prisma.transaction.findMany({
        where: { type: 'TRANSFER', toCustomerId: customerId, createdAt: { gte: dayAgo } },
      });
      const totalInflow = inflows.reduce((s, t) => s + t.amount, 0);

      // Sarah (rebound) NEVER receives an in-app notification because it would go to the fraudster's phone!
      const channel = isRebound ? 'SMS' : 'APP';
      const category = isRebound ? 'ACCOUNT_HOLDER_SMS' : 'ACCOUNT_HOLDER';
      const rebindDate = activeDevice ? activeDevice.firstSeen.toLocaleDateString('fr-FR') : "aujourd'hui";

      const message = isRebound
        ? `Votre compte illicocash a été lié à un nouveau téléphone le ${rebindDate}. Était-ce vous ?`
        : `MOKENGELI illicocash : votre compte a reçu ${totalInflow} $ de plusieurs inconnus et l'argent est ressorti aussitôt. Il est suspendu par précaution. Avez-vous fait ces opérations pour quelqu'un d'autre ?`;

      const notif = await this.prisma.notification.create({
        data: {
          target: 'CUSTOMER',
          targetId: customerId,
          channel,
          category,
          message,
        },
      });

      await this.events.emit({
        type: 'GUARDIAN_NOTIFIED',
        actor: 'GUARDIAN',
        summary: isRebound
          ? `SMS/Centre d'appels vers ${customer.name} (compte re-lié, jamais dans l'app)`
          : `Demande dans l'app à ${customer.name} (compte ancien suspect)`,
        payload: {
          notificationId: notif.id,
          target: 'CUSTOMER',
          targetId: customerId,
          customerName: customer.name,
          channel,
          category,
          message,
          choices: isRebound
            ? [
                { value: 'LENT', label: "Oui, j'ai confié mon compte à quelqu'un" },
                { value: 'NOT_RECOGNIZED', label: 'Non, je ne reconnais pas ce téléphone' },
              ]
            : [
                { value: 'LENT', label: "Oui, quelqu'un me l'a demandé" },
                { value: 'NOT_RECOGNIZED', label: 'Non, je ne reconnais pas ces opérations' },
              ],
        },
      });

      notifications.push(notif);
    }
    return notifications;
  }

  async respondFieldAgent(notificationId: string, answer: FieldAgentAnswer) {
    const notif = await this.prisma.notification.findUniqueOrThrow({ where: { id: notificationId } });
    await this.prisma.notification.update({
      where: { id: notificationId },
      data: { answer },
    });

    const agent = await this.prisma.fieldAgent.findUnique({ where: { code: notif.targetId } });

    if (answer === 'REFUSED') {
      if (notif.txId) {
        const tx = await this.prisma.transaction.findUnique({ where: { id: notif.txId } });
        if (tx && tx.status === 'HELD') {
          await this.prisma.transaction.update({
            where: { id: tx.id },
            data: { status: 'BLOCKED', resolvedAt: new Date() },
          });
          await this.events.emit({
            type: 'TX_BLOCKED',
            actor: 'GUARDIAN',
            summary: `Retrait de ${tx.amount} $ refusé par ${notif.targetId}`,
            payload: { txId: tx.id, code: notif.targetId },
          });
        }
      }

      await this.events.emit({
        type: 'FIELD_AGENT_RESPONDED',
        actor: 'GUARDIAN',
        summary: `Agent ${notif.targetId} coopère : retrait refusé (score inchangé)`,
        payload: { notificationId, code: notif.targetId, answer, agentRisk: agent?.risk ?? 0 },
      });

      return { status: 'OK', answer, agentRisk: agent?.risk ?? 0 };
    }

    // PAID_ANYWAY after alert -> +30 to agent score + new AGENT alert
    const newRisk = Math.min(100, (agent?.risk ?? 0) + 30);
    if (agent) {
      await this.prisma.fieldAgent.update({
        where: { code: agent.code },
        data: { risk: newRisk },
      });
    }

    if (notif.txId) {
      const tx = await this.prisma.transaction.findUnique({ where: { id: notif.txId } });
      if (tx && tx.status !== 'COMPLETED') {
        await this.prisma.transaction.update({
          where: { id: tx.id },
          data: { status: 'COMPLETED', resolvedAt: new Date() },
        });
      }
    }

    const reasons = [
      {
        ruleId: 'AGENT_PAID_ANYWAY',
        label: "L'agent a payé après réception de l'alerte MOKENGELI",
        weight: 30,
      },
    ];
    const alert = await this.prisma.alert.create({
      data: {
        entityType: 'AGENT',
        entityId: notif.targetId,
        clusterIds: JSON.stringify([]),
        score: newRisk,
        reasons: JSON.stringify(reasons),
        explanation: `L'agent ${notif.targetId} a déclaré avoir déjà remis l'argent après l'alerte. Score agent +30 (${newRisk}/100) ; vérification humaine recommandée sans présumer de complicité.`,
        status: 'OPEN',
      },
    });

    await this.events.emit({
      type: 'FIELD_AGENT_RESPONDED',
      actor: 'GUARDIAN',
      summary: `Agent ${notif.targetId} a payé malgré l'alerte (score +30 → ${newRisk})`,
      payload: { notificationId, code: notif.targetId, answer, agentRisk: newRisk },
    });

    await this.events.emit({
      type: 'ALERT_RAISED',
      actor: 'GUARDIAN',
      summary: `Nouvelle alerte AGENT sur ${notif.targetId} (score ${newRisk})`,
      payload: { alertId: alert.id, entityType: 'AGENT', entityId: notif.targetId, score: newRisk, reasons },
    });

    return { status: 'OK', answer, agentRisk: newRisk, alertId: alert.id };
  }

  async respondCustomer(notificationId: string, answer: CustomerAnswer, testimony?: string) {
    const notif = await this.prisma.notification.findUniqueOrThrow({ where: { id: notificationId } });
    await this.prisma.notification.update({
      where: { id: notificationId },
      data: { answer },
    });

    const customer = await this.prisma.customer.findUnique({ where: { id: notif.targetId } });
    const customerName = customer?.name ?? notif.targetId;

    if (answer === 'SCAMMED') {
      const frozenOrHeld = await this.prisma.transaction.findMany({
        where: { type: 'CASHOUT', isFraud: true, status: { in: ['HELD', 'BLOCKED'] } },
      });
      const recoverable = frozenOrHeld.reduce((s, t) => s + t.amount, 0);

      await this.events.emit({
        type: 'CUSTOMER_RESPONDED',
        actor: 'GUARDIAN',
        summary: `${customerName} confirme l'arnaque (dossier enrichi, ${recoverable} $ récupérables)`,
        payload: { notificationId, customerId: notif.targetId, answer, recoverable },
      });
      return { status: 'OK', answer, recoverable };
    }

    if (answer === 'LEGIT') {
      await this.events.emit({
        type: 'CUSTOMER_RESPONDED',
        actor: 'GUARDIAN',
        summary: `${customerName} indique une opération normale`,
        payload: { notificationId, customerId: notif.targetId, answer },
      });
      return { status: 'OK', answer };
    }

    if (answer === 'LENT') {
      if (customer && customer.status !== 'FROZEN') {
        await this.prisma.customer.update({
          where: { id: customer.id },
          data: { status: 'FROZEN' },
        });
      }
      const preventionMsg =
        "Prévention Rawbank : votre compte reste gelé. Vous restez responsable des opérations effectuées avec votre compte, et l'argent reçu provenait de victimes d'arnaques. Votre témoignage est joint au dossier fraude.";
      await this.prisma.notification.create({
        data: {
          target: 'CUSTOMER',
          targetId: notif.targetId,
          channel: notif.channel,
          category: 'PREVENTION',
          message: preventionMsg,
        },
      });
      await this.events.emit({
        type: 'CUSTOMER_RESPONDED',
        actor: 'GUARDIAN',
        summary: `${customerName} confirme avoir prêté son compte (compte gelé, témoignage enregistré)`,
        payload: {
          notificationId,
          customerId: notif.targetId,
          answer,
          classification: 'VOLUNTARY_OR_NAIVE_MULE',
          testimony: testimony ?? 'Contacté contre commission de 10 %',
        },
      });
      return { status: 'OK', answer, classification: 'LENT_FROZEN' };
    }

    // NOT_RECOGNIZED -> Reclassify as account hijacking victim
    if (customer) {
      await this.prisma.customer.update({
        where: { id: customer.id },
        data: { role: 'VICTIM', status: 'FROZEN' },
      });
    }
    const orientationMsg =
      "Votre cas est requalifié en piratage de compte. Vous êtes protégé comme victime : veuillez vous présenter dans une agence Rawbank avec votre pièce d'identité pour sécuriser votre accès.";
    await this.prisma.notification.create({
      data: {
        target: 'CUSTOMER',
        targetId: notif.targetId,
        channel: notif.channel,
        category: 'HIJACK_SUPPORT',
        message: orientationMsg,
      },
    });
    await this.events.emit({
      type: 'CUSTOMER_RESPONDED',
      actor: 'GUARDIAN',
      summary: `${customerName} ne reconnaît pas l'accès → requalifié en victime de piratage`,
      payload: {
        notificationId,
        customerId: notif.targetId,
        answer,
        classification: 'ACCOUNT_HIJACK_VICTIM',
      },
    });
    return { status: 'OK', answer, classification: 'ACCOUNT_HIJACK_VICTIM' };
  }

  async listNotifications() {
    return this.prisma.notification.findMany({ orderBy: { createdAt: 'desc' } });
  }
}
