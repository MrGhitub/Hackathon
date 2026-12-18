// Adaptateur entre les ports de l'Agent Rouge de l'équipe (ports.ts, scenarios.ts : code repris tel quel de
// louis370/Hackathon) et les services de cette branche (IllicoService, EventsService, LlmService, BlueService).
// Seul ce fichier et red.service.ts sont propres à notre intégration.
import type { PrismaService } from '../prisma.service';
import type { EventsService } from '../events/events.service';
import type { IllicoService, RunCtx as IllicoCtx } from '../illico/illico.service';
import type { LlmService } from '../llm/llm.service';
import type { BlueService } from '../blue/blue.service';
import type { AccountInfo, EventBus, FraudLearningPort, IllicoApi, LlmClient, PassedFraudTx, ProposedRule, RedCallContext, TxOutcome } from './ports';

/** Levée quand un scénario est interrompu (remise à zéro pendant l'attaque). */
export class RedCancelled extends Error {}

const toCtx = (ctx: RedCallContext): IllicoCtx => ({ runId: ctx.runId, isFraud: ctx.isFraud });

async function account(prisma: PrismaService, customerId: string, fallback: { deviceId?: string; role?: string } = {}): Promise<AccountInfo> {
  const c = await prisma.customer.findUnique({ where: { id: customerId }, include: { devices: { orderBy: { firstSeen: 'asc' } } } });
  if (!c) throw new Error(`Client introuvable : ${customerId}`);
  const active = c.devices.find((d) => d.active) ?? c.devices[c.devices.length - 1];
  return { id: c.id, customerId: c.id, name: c.name, phone: c.phone, deviceId: fallback.deviceId ?? active?.deviceId, role: c.role ?? fallback.role ?? 'CUSTOMER',
    balance: c.balance, createdAt: c.createdAt.toISOString() };
}

export function createBackendIllicoApi(illico: IllicoService, prisma: PrismaService, alive: () => boolean): IllicoApi {
  const guard = () => { if (!alive()) throw new RedCancelled('scénario interrompu'); };
  const cards = new Map<string, { customerId: string }>();
  let cardSeq = 1;
  const ensureRecipient = async (phone: string, ctx: RedCallContext) => {
    if (await prisma.customer.findUnique({ where: { phone } })) return;
    await illico.createAccount({ name: `Bénéficiaire ${phone}`, phone, deviceId: `dev-benef-${phone.replace(/\D/g, '')}` }, toCtx(ctx));
  };
  const setRole = (customerId: string, role?: string) => (role ? prisma.customer.update({ where: { id: customerId }, data: { role } }) : Promise.resolve(null));

  return {
    // Pas de module opérateur (SIM swap) dans ce prototype : l'étape est sans effet, comme côté équipe.
    simSwap: async () => { guard(); },
    otpRequest: async () => { guard(); return { otp: '000000' }; },
    otpVerify: async (phone, _otp, deviceId, ctx) => {
      guard();
      const c = await prisma.customer.findUnique({ where: { phone } });
      if (!c) throw new Error(`Client introuvable pour ${phone}`);
      await illico.rebind({ customerId: c.id, deviceId }, toCtx(ctx));
      return { customerId: c.id };
    },
    onboarding: async (input, ctx) => { guard(); const c = await illico.createAccount({ name: input.name, phone: input.phone, deviceId: input.deviceId }, toCtx(ctx)); return { customerId: c.id }; },
    createAccount: async (input, ctx) => {
      guard();
      const c = await illico.createAccount({ name: input.name, phone: input.phone, deviceId: input.deviceId, backdateHours: input.backdateHours, role: input.role }, toCtx(ctx));
      return account(prisma, c.id, { deviceId: input.deviceId, role: input.role });
    },
    markRole: async (input) => { guard(); await setRole(input.customerId, input.role); return account(prisma, input.customerId, { role: input.role }); },
    rebind: async (input, ctx) => {
      guard();
      await setRole(input.customerId, input.markRole);
      await illico.rebind({ customerId: input.customerId, deviceId: input.deviceId, backdateHours: input.backdateHours }, ctx ? toCtx(ctx) : { isFraud: true });
      return account(prisma, input.customerId, { deviceId: input.deviceId, role: input.markRole });
    },
    getAccount: (customerId) => account(prisma, customerId),
    cashin: async (input, ctx) => {
      guard();
      const tx = await prisma.$transaction(async (db) => {
        await db.customer.update({ where: { id: input.customerId }, data: { balance: { increment: input.amount } } });
        return db.transaction.create({ data: { type: 'CASHIN', customerId: input.customerId, amount: input.amount, status: 'COMPLETED', isFraud: ctx.isFraud, scenarioRunId: ctx.runId, resolvedAt: new Date() } });
      });
      return { txId: tx.id, status: 'COMPLETED', riskScore: 0 };
    },
    transfer: async (input, ctx) => {
      guard();
      const from = input.fromCustomerId ?? input.from;
      if (!from) throw new Error('fromCustomerId manquant');
      await ensureRecipient(input.toPhone, ctx);
      const r = await illico.transfer({ fromCustomerId: from, toPhone: input.toPhone, amount: input.amount }, toCtx(ctx));
      // CAPPED / CONFIRM_REQUIRED (protections Guardian) : l'argent n'est pas parti
      const status: TxOutcome['status'] = r.status === 'COMPLETED' ? 'COMPLETED' : r.status === 'CONFIRM_REQUIRED' ? 'PENDING' : 'BLOCKED';
      return { txId: r.txId, status };
    },
    createCard: async (input, ctx) => { guard(); const cardId = `card-${ctx.runId}-${cardSeq++}`; cards.set(cardId, { customerId: input.customerId }); return { cardId }; },
    spendCard: async (input, ctx) => {
      guard();
      const card = cards.get(input.cardId);
      if (!card) throw new Error(`Carte inconnue : ${input.cardId}`);
      const status: TxOutcome['status'] = ctx.shield ? 'PENDING' : 'COMPLETED';
      const tx = await prisma.transaction.create({ data: { type: 'CARD_SPEND', customerId: card.customerId, amount: input.amount, status, isFraud: ctx.isFraud, scenarioRunId: ctx.runId,
        resolvedAt: status === 'COMPLETED' ? new Date() : null } });
      return { txId: tx.id, status, riskScore: 0 };
    },
    cashout: async (a, b, c) => {
      guard();
      const [code, input, ctx] = typeof a === 'string'
        ? [a, b as { customerId: string; amount: number }, c ?? { shield: false, runId: 'manual', isFraud: true }]
        : [a.agentCode, { customerId: a.customerId, amount: a.amount }, b as RedCallContext];
      if (!(input.amount > 0)) return { txId: '', status: 'BLOCKED' as const }; // rien à retirer
      const r: any = await illico.cashout(code, input, toCtx(ctx));
      return { txId: r.txId, status: r.status, riskScore: r.risk?.score };
    },
    getVictimId: async (phone) => { const c = await prisma.customer.findUnique({ where: { phone } }); if (!c) throw new Error(`Client introuvable pour ${phone}`); return c.id; },
    getCustomerBalance: async (customerId) => (await account(prisma, customerId)).balance,
    ensureAgedDevice: async (customerId, deviceId, ageHours) => {
      const firstSeen = new Date(Date.now() - ageHours * 3600e3);
      await prisma.deviceLink.upsert({ where: { deviceId_customerId: { deviceId, customerId } }, update: { firstSeen, active: false }, create: { deviceId, customerId, firstSeen, active: false } });
    },
  };
}

export const createBackendEventBus = (events: EventsService): EventBus => ({ emit: (e) => events.emit(e) });

export const createBackendLlmClient = (llm: LlmService): LlmClient => ({
  complete: (input) => llm.runAgent(input.system, input.prompt, [], async () => ({}), 1),
});

/** Apprentissage : la fraude passée est confiée à l'agent Bleu de cette branche (blue.learn), qui propose une règle testée. */
export function createBackendFraudLearningPort(prisma: PrismaService, blue: BlueService): FraudLearningPort {
  return {
    getPassedFrauds: async (runId) => {
      const txs = await prisma.transaction.findMany({ where: { scenarioRunId: runId, isFraud: true, status: 'COMPLETED', type: { not: 'CASHIN' } }, orderBy: { createdAt: 'asc' } });
      return txs.map((t): PassedFraudTx => ({ txId: t.id, type: t.type, customerId: t.customerId, amount: t.amount, toPhone: t.toPhone ?? undefined, metrics: {} }));
    },
    notifyBlueAgent: async ({ runId }) => {
      const before = new Date();
      await blue.enqueue(() => blue.learn(runId));
      const pend = await prisma.pendingAction.findFirst({ where: { name: 'activate_rule', createdAt: { gte: before } }, orderBy: { createdAt: 'desc' } });
      const ruleId = pend ? (JSON.parse(pend.args || '{}') as { ruleId?: string }).ruleId : undefined;
      const rule = ruleId ? await prisma.rule.findUnique({ where: { id: ruleId } }) : null;
      return rule ? { proposedRuleId: rule.id, proposedRule: { id: rule.id, label: rule.label, weight: rule.weight, source: rule.source, active: rule.active } as ProposedRule } : {};
    },
  };
}
