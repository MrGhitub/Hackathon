import type { BlueService } from '../blue/blue.service';
import type { EventsService } from '../events/events.service';
import type { IllicoService } from '../illico/illico.service';
import type { LlmService } from '../llm/llm.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { FeaturesService } from '../risk/features.service';
import type {
  AccountInfo,
  EventBus,
  FraudLearningPort,
  IllicoApi,
  LlmClient,
  PassedFraudTx,
  ProposedRule,
  RedCallContext,
  TxOutcome,
} from './ports';

function toIlicoRunCtx(ctx: RedCallContext) {
  return { isFraud: ctx.isFraud, runId: ctx.runId };
}

function toAccountInfo(
  customer: any,
  fallback?: { deviceId?: string; role?: string },
): AccountInfo {
  const devices: any[] = Array.isArray(customer?.devices) ? customer.devices : [];
  const active = devices.find((d) => d.active) ?? devices[devices.length - 1];
  const createdAt =
    customer?.createdAt instanceof Date
      ? customer.createdAt.toISOString()
      : new Date(customer?.createdAt ?? Date.now()).toISOString();
  return {
    id: customer.id,
    customerId: customer.id,
    name: customer.name,
    phone: customer.phone,
    deviceId: fallback?.deviceId ?? active?.deviceId,
    role: customer.role ?? fallback?.role ?? 'CUSTOMER',
    balance: customer.balance ?? 0,
    createdAt,
  };
}

/**
 * Adaptateur direct entre les ports de l'Agent Rouge et les vrais services
 * NestJS/Prisma du backend (aucun mock, aucun HTTP interne).
 */
export function createBackendIllicoApi(
  illico: IllicoService,
  prisma: PrismaService,
): IllicoApi {
  const cards = new Map<string, { customerId: string; deviceId: string }>();
  let cardSeq = 1;

  async function ensureRecipient(
    phone: string,
    ctx: RedCallContext,
  ): Promise<void> {
    const existing = await prisma.customer.findUnique({ where: { phone } });
    if (existing) return;
    const digits = phone.replace(/\D/g, '') || String(Date.now());
    await illico.createAccount(
      {
        name: `Bénéficiaire ${phone}`,
        phone,
        deviceId: `dev-benef-${digits}`,
        role: 'CUSTOMER',
      },
      toIlicoRunCtx(ctx),
    );
  }

  return {
    simSwap: async (_phone, _ctx) => {
      // Le backend MOKENGELI ne modélise pas le module Telco/SIM swap v1 :
      // l'action est sans effet côté scénario v2 (réseau de mules).
    },

    otpRequest: async (_phone, _ctx) => ({ otp: '000000' }),

    otpVerify: async (phone, _otp, deviceId, ctx) => {
      const customer = await prisma.customer.findUnique({ where: { phone } });
      if (!customer) throw new Error(`Customer not found for phone ${phone}`);
      await illico.rebindDevice(
        { customerId: customer.id, deviceId },
        toIlicoRunCtx(ctx),
      );
      return { customerId: customer.id };
    },

    onboarding: async (input, ctx) => {
      const account = await illico.createAccount(
        {
          name: input.name,
          phone: input.phone,
          deviceId: input.deviceId,
          role: 'CUSTOMER',
        },
        toIlicoRunCtx(ctx),
      );
      return { customerId: account.id };
    },

    createAccount: async (input, ctx) => {
      const account = await illico.createAccount(
        {
          name: input.name,
          phone: input.phone,
          deviceId: input.deviceId,
          backdateHours: input.backdateHours,
          role: input.role,
        },
        toIlicoRunCtx(ctx),
      );
      return toAccountInfo(account, {
        deviceId: input.deviceId,
        role: input.role,
      });
    },

    markRole: async (input, _ctx) => {
      await illico.markRole(input);
      const customer = await prisma.customer.findUniqueOrThrow({
        where: { id: input.customerId },
        include: { devices: { orderBy: { firstSeen: 'asc' } } },
      });
      return toAccountInfo(customer, { role: input.role });
    },

    rebind: async (input, ctx) => {
      const callCtx = ctx ?? {
        shield: false,
        runId: 'manual',
        isFraud: true,
      };
      const customer = await illico.rebindDevice(
        {
          customerId: input.customerId,
          deviceId: input.deviceId,
          backdateHours: input.backdateHours,
          markRole: input.markRole,
        },
        toIlicoRunCtx(callCtx),
      );
      return toAccountInfo(customer, {
        deviceId: input.deviceId,
        role: input.markRole,
      });
    },

    getAccount: async (customerId) => {
      const customer = await prisma.customer.findUnique({
        where: { id: customerId },
        include: { devices: { orderBy: { firstSeen: 'asc' } } },
      });
      if (!customer) throw new Error(`Customer not found: ${customerId}`);
      return toAccountInfo(customer);
    },

    cashin: async (input, ctx) => {
      const customer = await prisma.customer.findUnique({
        where: { id: input.customerId },
      });
      if (!customer) throw new Error(`Customer not found: ${input.customerId}`);
      const tx = await prisma.$transaction(async (db) => {
        await db.customer.update({
          where: { id: input.customerId },
          data: { balance: { increment: input.amount } },
        });
        return db.transaction.create({
          data: {
            type: 'CASHIN',
            customerId: input.customerId,
            amount: input.amount,
            status: 'COMPLETED',
            isFraud: ctx.isFraud,
            scenarioRunId: ctx.runId,
            resolvedAt: new Date(),
          },
        });
      });
      return { txId: tx.id, status: 'COMPLETED', riskScore: 0 };
    },

    transfer: async (input, ctx) => {
      const fromId = input.fromCustomerId ?? input.from;
      if (!fromId) throw new Error('fromCustomerId manquant');
      await ensureRecipient(input.toPhone, ctx);
      const tx = await illico.transfer(
        {
          fromCustomerId: fromId,
          toPhone: input.toPhone,
          amount: input.amount,
        },
        toIlicoRunCtx(ctx),
      );
      return {
        txId: tx.id,
        status: tx.status as TxOutcome['status'],
      };
    },

    createCard: async (input, ctx) => {
      const cardId = `card-${ctx.runId}-${cardSeq++}`;
      cards.set(cardId, {
        customerId: input.customerId,
        deviceId: input.deviceId,
      });
      return { cardId };
    },

    spendCard: async (input, ctx) => {
      const card = cards.get(input.cardId);
      if (!card) throw new Error(`Card not found: ${input.cardId}`);
      const status: TxOutcome['status'] = ctx.shield ? 'PENDING' : 'COMPLETED';
      const tx = await prisma.transaction.create({
        data: {
          type: 'CARD_SPEND',
          customerId: card.customerId,
          amount: input.amount,
          status,
          isFraud: ctx.isFraud,
          scenarioRunId: ctx.runId,
          resolvedAt: status === 'COMPLETED' ? new Date() : null,
        },
      });
      return { txId: tx.id, status, riskScore: 0 };
    },

    cashout: async (
      inputOrAgent:
        | { agentCode: string; customerId: string; amount: number }
        | string,
      inputOrCtx?:
        | { customerId: string; amount: number }
        | RedCallContext,
      maybeCtx?: RedCallContext,
    ) => {
      let agentCode: string;
      let input: { customerId: string; amount: number };
      let ctx: RedCallContext;

      if (typeof inputOrAgent === 'string') {
        agentCode = inputOrAgent;
        input = inputOrCtx as { customerId: string; amount: number };
        ctx = maybeCtx ?? {
          shield: false,
          runId: 'manual',
          isFraud: true,
        };
      } else {
        agentCode = inputOrAgent.agentCode;
        input = {
          customerId: inputOrAgent.customerId,
          amount: inputOrAgent.amount,
        };
        ctx = inputOrCtx as RedCallContext;
      }

      const result = (await illico.cashout(
        agentCode,
        { customerId: input.customerId, amount: input.amount },
        toIlicoRunCtx(ctx),
      )) as any;

      return {
        txId: result.txId,
        status: result.status as TxOutcome['status'],
        riskScore: result.risk?.score,
      };
    },

    getVictimId: async (phone) => {
      const customer = await prisma.customer.findUnique({ where: { phone } });
      if (!customer) throw new Error(`Customer not found for phone ${phone}`);
      return customer.id;
    },

    getCustomerBalance: async (customerId) => {
      const customer = await prisma.customer.findUnique({
        where: { id: customerId },
      });
      if (!customer) throw new Error(`Customer not found: ${customerId}`);
      return customer.balance;
    },

    ensureAgedDevice: async (customerId, deviceId, ageHours) => {
      const firstSeen = new Date(Date.now() - ageHours * 3600 * 1000);
      const existing = await prisma.deviceLink.findUnique({
        where: { deviceId_customerId: { deviceId, customerId } },
      });
      if (existing) {
        await prisma.deviceLink.update({
          where: { id: existing.id },
          data: { firstSeen, active: false },
        });
      } else {
        await prisma.deviceLink.create({
          data: { deviceId, customerId, firstSeen, active: false },
        });
      }
    },
  };
}

export function createBackendEventBus(events: EventsService): EventBus {
  return {
    emit: (event) => events.emit(event),
  };
}

export function createBackendLlmClient(llm: LlmService): LlmClient {
  return {
    complete: async (input) => {
      const res = await llm.chat({
        system: input.system,
        messages: [{ role: 'user', content: input.prompt }],
        maxTokens: 400,
      });
      return res.text;
    },
  };
}

export function createBackendFraudLearningPort(deps: {
  prisma: PrismaService;
  features: FeaturesService;
  blue: BlueService;
}): FraudLearningPort {
  const { prisma, features, blue } = deps;

  return {
    getPassedFrauds: async (runId) => {
      const txs = await prisma.transaction.findMany({
        where: {
          scenarioRunId: runId,
          isFraud: true,
          status: 'COMPLETED',
          type: { not: 'CASHIN' },
        },
        orderBy: { createdAt: 'asc' },
      });

      const passed: PassedFraudTx[] = [];
      for (const tx of txs) {
        const metrics: Record<string, number | boolean> = {};
        if (tx.type === 'CASHOUT') {
          try {
            const computed = await features.compute({
              kind: 'CASHOUT',
              txId: tx.id,
            });
            for (const [key, value] of Object.entries(computed)) {
              metrics[key] = value;
            }
          } catch {
            // Métriques indisponibles : le Blue Agent utilisera le fallback.
          }
        }
        passed.push({
          txId: tx.id,
          type: tx.type,
          customerId: tx.customerId,
          amount: tx.amount,
          toPhone: tx.toPhone ?? undefined,
          metrics,
        });
      }
      return passed;
    },

    notifyBlueAgent: async (input) => {
      const rule = (await blue.learnFromMissedFrauds(
        input.passedFrauds.map((tx) => tx.txId),
      )) as any;
      if (!rule) return {};
      return {
        proposedRuleId: rule.id,
        proposedRule: rule as ProposedRule,
      };
    },
  };
}
