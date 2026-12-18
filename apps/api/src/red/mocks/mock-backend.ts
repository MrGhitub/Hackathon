import type { MkEvent } from '../../../../../packages/shared/events.ts';
import type {
  AccountInfo,
  EventBus,
  FraudLearningPort,
  IllicoApi,
  PassedFraudTx,
  ProposedRule,
  RedCallContext,
  TxOutcome,
} from '../ports.ts';

export const AGENT_ZONES: Record<string, string> = {
  'AG-001': 'Limete',
  'AG-002': 'Gombe',
  'AG-003': 'Matete',
  'AG-007': 'Masina',
  'AG-008': 'Kimbanseke',
  'AG-009': "N'djili",
};

/**
 * Regroupement géographique utilisé par la métrique découverte
 * `sync_cashout_accounts_2h` (les 3 agents voisins sont dans la même zone).
 */
export const AGENT_ZONE_GROUPS: Record<string, string> = {
  'AG-007': 'TSHANGU',
  'AG-008': 'TSHANGU',
  'AG-009': 'TSHANGU',
};

export const AGENT_INITIAL_FLOATS: Record<string, number> = {
  'AG-001': 5000,
  'AG-002': 5000,
  'AG-003': 5000,
  'AG-007': 5000,
  'AG-008': 5000,
  'AG-009': 5000,
};

interface MockCustomer {
  id: string;
  name: string;
  phone: string;
  balance: number;
  avgTx: number;
  avgInflow: number;
  selfieHash: string;
  role: 'CUSTOMER' | 'VICTIM' | 'MULE' | 'LENT';
  createdAt: number;
  devices: Map<string, number>; // deviceId -> firstSeen timestamp
  activeDeviceId: string;
  rebindAt?: number;
  beneficiaries: Set<string>;
}

export interface MockTransactionRecord {
  id: string;
  type: 'TRANSFER' | 'CARD_SPEND' | 'CASHOUT' | 'CASHIN';
  customerId: string;
  toPhone?: string;
  agentCode?: string;
  zone?: string;
  zoneGroup?: string;
  cardId?: string;
  amount: number;
  status: 'PENDING' | 'HELD' | 'COMPLETED' | 'BLOCKED';
  riskScore: number;
  isFraud: boolean;
  scenarioRunId: string;
  createdAt: number;
}

function toAccountInfo(c: MockCustomer): AccountInfo {
  return {
    id: c.id,
    customerId: c.id,
    name: c.name,
    phone: c.phone,
    deviceId: c.activeDeviceId,
    role: c.role,
    balance: c.balance,
    createdAt: new Date(c.createdAt).toISOString(),
  };
}

export class MockEventBus implements EventBus {
  public readonly events: MkEvent[] = [];
  private readonly listeners = new Set<(event: MkEvent) => void>();
  private seq = 1;

  subscribe(listener: (event: MkEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  clear(): void {
    this.events.length = 0;
  }

  async emit(event: Omit<MkEvent, 'id' | 'createdAt'>): Promise<MkEvent> {
    const saved: MkEvent = {
      ...event,
      id: `evt-${this.seq++}`,
      createdAt: new Date().toISOString(),
    };
    this.events.push(saved);
    for (const listener of this.listeners) {
      listener(saved);
    }
    return saved;
  }
}

/**
 * Simule IllicoModule + TelcoModule en mémoire pour exécuter et tester
 * l'Agent Rouge v1 (scénarios A/B/A_VARIANT/MONEY_LAUNDERING) et v2 (BASE/EVASION)
 * sans base de données ni serveur HTTP.
 *
 * Séparation stricte : ce mock ne calcule aucun score et ne produit jamais
 * HELD/BLOCKED. Bouclier OFF -> COMPLETED, bouclier ON -> PENDING.
 */
export class MockIllicoApi implements IllicoApi {
  private readonly eventBus: EventBus;
  public readonly customers = new Map<string, MockCustomer>();
  public readonly simSwaps = new Map<string, number>();
  public readonly otps = new Map<string, string>();
  public readonly cards = new Map<string, { customerId: string; createdAt: number }>();
  public readonly transactions: MockTransactionRecord[] = [];
  public readonly agentFloats = new Map<string, number>();
  private seq = 1;

  constructor(eventBus: EventBus) {
    this.eventBus = eventBus;
    this.seed();
  }

  seed(): void {
    this.customers.clear();
    this.simSwaps.clear();
    this.otps.clear();
    this.cards.clear();
    this.transactions.length = 0;
    this.agentFloats.clear();
    for (const [code, float] of Object.entries(AGENT_INITIAL_FLOATS)) {
      this.agentFloats.set(code, float);
    }

    const now = Date.now();
    const DAY = 24 * 3600 * 1000;

    // Victime historique v1 (scénarios A / A_VARIANT)
    const victimDevices = new Map<string, number>();
    victimDevices.set('dev-victim-old', now - 90 * DAY);
    this.customers.set('cust-mireille', {
      id: 'cust-mireille',
      name: 'Mireille K.',
      phone: '+243810000001',
      balance: 1500,
      avgTx: 60,
      avgInflow: 60,
      selfieHash: 'selfie-mireille',
      role: 'CUSTOMER',
      createdAt: now - 180 * DAY,
      devices: victimDevices,
      activeDeviceId: 'dev-victim-old',
      beneficiaries: new Set(['+243810000010', '+243810000011', '+243810000012']),
    });

    const addAccount = (input: {
      id: string;
      name: string;
      phone: string;
      deviceId: string;
      balance: number;
      avgInflow: number;
      role: 'CUSTOMER' | 'VICTIM' | 'MULE' | 'LENT';
      createdAt: number;
    }) => {
      const devices = new Map<string, number>();
      devices.set(input.deviceId, input.createdAt);
      this.customers.set(input.id, {
        id: input.id,
        name: input.name,
        phone: input.phone,
        balance: input.balance,
        avgTx: 50,
        avgInflow: input.avgInflow,
        selfieHash: `selfie-${input.id}`,
        role: input.role,
        createdAt: input.createdAt,
        devices,
        activeDeviceId: input.deviceId,
        beneficiaries: new Set(),
      });
    };

    // 3 victimes du scénario réseau de mules (§7.2)
    addAccount({
      id: 'victim-papy',
      name: 'Papy M.',
      phone: '+243811000001',
      deviceId: 'dev-victim-papy',
      balance: 800,
      avgInflow: 150,
      role: 'VICTIM',
      createdAt: now - 220 * DAY,
    });
    addAccount({
      id: 'victim-grace',
      name: 'Grâce N.',
      phone: '+243811000002',
      deviceId: 'dev-victim-grace',
      balance: 700,
      avgInflow: 150,
      role: 'VICTIM',
      createdAt: now - 200 * DAY,
    });
    addAccount({
      id: 'victim-heritier',
      name: 'Héritier K.',
      phone: '+243811000003',
      deviceId: 'dev-victim-heritier',
      balance: 600,
      avgInflow: 120,
      role: 'VICTIM',
      createdAt: now - 180 * DAY,
    });

    // 2 futurs comptes prêtés : Jonathan (2 ans) et Sarah (8 mois)
    addAccount({
      id: 'cust-jonathan',
      name: 'Jonathan B.',
      phone: '+243822000001',
      deviceId: 'dev-jonathan',
      balance: 200,
      avgInflow: 40,
      role: 'CUSTOMER',
      createdAt: now - 730 * DAY,
    });
    addAccount({
      id: 'cust-sarah',
      name: 'Sarah L.',
      phone: '+243822000002',
      deviceId: 'dev-sarah',
      balance: 150,
      avgInflow: 30,
      role: 'CUSTOMER',
      createdAt: now - 240 * DAY,
    });

    // 15 clients normaux (bruit de fond pour les faux positifs)
    for (let i = 1; i <= 15; i++) {
      const n = String(i).padStart(2, '0');
      addAccount({
        id: `cust-normal-${n}`,
        name: `Client Normal ${i}`,
        phone: `+2438120000${n}`,
        deviceId: `dev-normal-${n}`,
        balance: 100 + i * 10,
        avgInflow: 50,
        role: 'CUSTOMER',
        createdAt: now - (30 + i * 20) * DAY,
      });
    }

    // Expéditeurs jamais vus utilisés par la variante EVASION
    for (let i = 1; i <= 15; i++) {
      const n = String(i).padStart(2, '0');
      addAccount({
        id: `evasion-victim-${n}`,
        name: `Expéditeur Inconnu ${i}`,
        phone: `+2438130000${n}`,
        deviceId: `dev-${`evasion-victim-${n}`}`,
        balance: 1000,
        avgInflow: 100,
        role: 'VICTIM',
        createdAt: now - (60 + i * 5) * DAY,
      });
    }
  }

  async getVictimId(phone: string): Promise<string> {
    for (const c of this.customers.values()) {
      if (c.phone === phone) return c.id;
    }
    throw new Error(`Customer not found for phone ${phone}`);
  }

  async getCustomerBalance(customerId: string): Promise<number> {
    const c = this.customers.get(customerId);
    if (!c) throw new Error(`Customer not found: ${customerId}`);
    return c.balance;
  }

  async getAccount(customerId: string): Promise<AccountInfo> {
    const c = this.customers.get(customerId);
    if (!c) throw new Error(`Customer not found: ${customerId}`);
    return toAccountInfo(c);
  }

  async ensureAgedDevice(
    customerId: string,
    deviceId: string,
    ageHours: number,
  ): Promise<void> {
    const c = this.customers.get(customerId);
    if (!c) throw new Error(`Customer not found: ${customerId}`);
    c.devices.set(deviceId, Date.now() - ageHours * 3600 * 1000);
  }

  async simSwap(phone: string, ctx: RedCallContext): Promise<void> {
    this.simSwaps.set(phone, Date.now());
    await this.eventBus.emit({
      type: 'SIM_SWAPPED',
      actor: ctx.isFraud ? 'RED' : 'SYSTEM',
      scenarioRunId: ctx.runId,
      summary: `SIM swap détecté sur ${phone}`,
      payload: { phone },
    });
  }

  async otpRequest(phone: string, ctx: RedCallContext): Promise<{ otp: string }> {
    const otp = '482910';
    this.otps.set(phone, otp);
    await this.eventBus.emit({
      type: 'OTP_REQUESTED',
      actor: ctx.isFraud ? 'RED' : 'SYSTEM',
      scenarioRunId: ctx.runId,
      summary: `OTP demandé pour ${phone}`,
      payload: { phone, otp },
    });
    return { otp };
  }

  async otpVerify(
    phone: string,
    otp: string,
    deviceId: string,
    ctx: RedCallContext,
  ): Promise<{ customerId: string }> {
    if (this.otps.get(phone) !== otp) {
      throw new Error('OTP invalide');
    }
    const customerId = await this.getVictimId(phone);
    const c = this.customers.get(customerId)!;
    const isNewDevice = !c.devices.has(deviceId);
    if (isNewDevice) {
      c.devices.set(deviceId, Date.now());
      c.activeDeviceId = deviceId;
    }
    await this.eventBus.emit({
      type: isNewDevice ? 'NEW_DEVICE_LOGIN' : 'OTP_VERIFIED',
      actor: ctx.isFraud ? 'RED' : 'SYSTEM',
      scenarioRunId: ctx.runId,
      summary: `Connexion depuis ${deviceId}`,
      payload: { phone, deviceId, customerId },
    });
    return { customerId };
  }

  async createAccount(
    input: {
      name: string;
      phone: string;
      deviceId: string;
      backdateHours?: number;
      role?: 'CUSTOMER' | 'VICTIM' | 'MULE' | 'LENT';
      email?: string;
      selfieHash?: string;
    },
    ctx: RedCallContext,
  ): Promise<AccountInfo> {
    for (const existing of this.customers.values()) {
      if (existing.phone === input.phone) {
        throw new Error(`Customer already exists for phone ${input.phone}`);
      }
    }

    const id = `cust-mule-${this.seq++}`;
    const createdAt = Date.now() - (input.backdateHours ?? 0) * 3600 * 1000;
    const role = input.role ?? 'CUSTOMER';
    const devices = new Map<string, number>();
    devices.set(input.deviceId, createdAt);
    const customer: MockCustomer = {
      id,
      name: input.name,
      phone: input.phone,
      balance: 0,
      avgTx: 50,
      avgInflow: 50,
      selfieHash: input.selfieHash ?? `selfie-${input.name}`,
      role,
      createdAt,
      devices,
      activeDeviceId: input.deviceId,
      beneficiaries: new Set(),
    };
    this.customers.set(id, customer);

    await this.eventBus.emit({
      type: 'ACCOUNT_CREATED',
      actor: ctx.isFraud ? 'RED' : 'SYSTEM',
      scenarioRunId: ctx.runId,
      summary: `Compte créé : ${input.name}`,
      payload: {
        customerId: id,
        name: input.name,
        phone: input.phone,
        deviceId: input.deviceId,
        role,
        backdateHours: input.backdateHours ?? 0,
        ...(input.selfieHash ? { selfieHash: input.selfieHash } : {}),
      },
    });
    return toAccountInfo(customer);
  }

  async onboarding(
    input: {
      name: string;
      phone: string;
      email: string;
      selfieHash: string;
      deviceId: string;
    },
    ctx: RedCallContext,
  ): Promise<{ customerId: string }> {
    const account = await this.createAccount(
      {
        name: input.name,
        phone: input.phone,
        email: input.email,
        selfieHash: input.selfieHash,
        deviceId: input.deviceId,
        role: 'CUSTOMER',
      },
      ctx,
    );
    return { customerId: account.customerId };
  }

  async markRole(
    input: {
      customerId: string;
      role: 'CUSTOMER' | 'VICTIM' | 'MULE' | 'LENT';
    },
    _ctx?: RedCallContext,
  ): Promise<AccountInfo> {
    const c = this.customers.get(input.customerId);
    if (!c) throw new Error(`Customer not found: ${input.customerId}`);
    c.role = input.role;
    return toAccountInfo(c);
  }

  async rebind(
    input: {
      customerId: string;
      deviceId: string;
      backdateHours?: number;
      markRole?: 'CUSTOMER' | 'VICTIM' | 'MULE' | 'LENT';
    },
    ctx?: RedCallContext,
  ): Promise<AccountInfo> {
    const c = this.customers.get(input.customerId);
    if (!c) throw new Error(`Customer not found: ${input.customerId}`);
    const previousDeviceId = c.activeDeviceId;
    const rebindAt = Date.now() - (input.backdateHours ?? 0) * 3600 * 1000;

    // Une seule session active par compte : l'ancien appareil est désactivé.
    c.devices.clear();
    c.devices.set(input.deviceId, rebindAt);
    c.activeDeviceId = input.deviceId;
    c.rebindAt = rebindAt;
    if (input.markRole) {
      c.role = input.markRole;
    }

    const runCtx = ctx ?? { shield: false, runId: 'manual', isFraud: true };
    await this.eventBus.emit({
      type: 'DEVICE_REBOUND',
      actor: runCtx.isFraud ? 'RED' : 'SYSTEM',
      scenarioRunId: runCtx.runId,
      summary: `Compte ${c.name} re-lié au téléphone ${input.deviceId}`,
      payload: {
        customerId: c.id,
        deviceId: input.deviceId,
        previousDeviceId,
        backdateHours: input.backdateHours ?? 0,
        role: c.role,
      },
    });
    return toAccountInfo(c);
  }

  async cashin(
    input: { customerId: string; amount: number },
    ctx: RedCallContext,
  ): Promise<TxOutcome> {
    const c = this.customers.get(input.customerId);
    if (!c) throw new Error(`Customer not found: ${input.customerId}`);
    c.balance += input.amount;
    const txId = `tx-${this.seq++}`;
    this.transactions.push({
      id: txId,
      type: 'CASHIN',
      customerId: input.customerId,
      amount: input.amount,
      status: 'COMPLETED',
      riskScore: 0,
      isFraud: ctx.isFraud,
      scenarioRunId: ctx.runId,
      createdAt: Date.now(),
    });
    return { txId, status: 'COMPLETED', riskScore: 0 };
  }

  async transfer(
    input: {
      fromCustomerId?: string;
      from?: string;
      toPhone: string;
      amount: number;
      deviceId?: string;
    },
    ctx: RedCallContext,
  ): Promise<TxOutcome> {
    const fromCustomerId = input.fromCustomerId ?? input.from;
    if (!fromCustomerId) throw new Error('fromCustomerId manquant');
    const c = this.customers.get(fromCustomerId);
    if (!c) throw new Error(`Customer not found: ${fromCustomerId}`);

    const txId = `tx-${this.seq++}`;
    await this.eventBus.emit({
      type: 'TRANSFER_REQUESTED',
      actor: ctx.isFraud ? 'RED' : 'SYSTEM',
      scenarioRunId: ctx.runId,
      summary: `Transfert de ${input.amount} $ vers ${input.toPhone}`,
      payload: {
        txId,
        fromCustomerId,
        amount: input.amount,
        toPhone: input.toPhone,
      },
    });

    // Séparation stricte : pas de score ni de blocage ici.
    // Bouclier OFF -> COMPLETED ; bouclier ON -> PENDING (sauf transferts
    // v2 enregistrés pour alimenter le graphe).
    const status: TxOutcome['status'] =
      ctx.shield && !ctx.transferAlwaysCompleted ? 'PENDING' : 'COMPLETED';
    if (status === 'COMPLETED') {
      this.applyTransferBalances(c, input.toPhone, input.amount);
    }

    this.transactions.push({
      id: txId,
      type: 'TRANSFER',
      customerId: fromCustomerId,
      toPhone: input.toPhone,
      amount: input.amount,
      status,
      riskScore: 0,
      isFraud: ctx.isFraud,
      scenarioRunId: ctx.runId,
      createdAt: Date.now(),
    });

    return { txId, status, riskScore: 0 };
  }

  async createCard(
    input: { customerId: string; deviceId: string },
    ctx: RedCallContext,
  ): Promise<{ cardId: string }> {
    const cardId = `card-${this.seq++}`;
    this.cards.set(cardId, { customerId: input.customerId, createdAt: Date.now() });
    await this.eventBus.emit({
      type: 'CARD_CREATED',
      actor: ctx.isFraud ? 'RED' : 'SYSTEM',
      scenarioRunId: ctx.runId,
      summary: `Carte virtuelle créée (${cardId})`,
      payload: { cardId, deviceId: input.deviceId },
    });
    return { cardId };
  }

  async spendCard(
    input: { cardId: string; amount: number; merchant: string },
    ctx: RedCallContext,
  ): Promise<TxOutcome> {
    const card = this.cards.get(input.cardId);
    if (!card) throw new Error(`Card not found: ${input.cardId}`);
    const txId = `tx-${this.seq++}`;
    const status: TxOutcome['status'] = ctx.shield ? 'PENDING' : 'COMPLETED';

    this.transactions.push({
      id: txId,
      type: 'CARD_SPEND',
      customerId: card.customerId,
      cardId: input.cardId,
      amount: input.amount,
      status,
      riskScore: 0,
      isFraud: ctx.isFraud,
      scenarioRunId: ctx.runId,
      createdAt: Date.now(),
    });

    await this.eventBus.emit({
      type: 'CARD_SPEND_REQUESTED',
      actor: ctx.isFraud ? 'RED' : 'SYSTEM',
      scenarioRunId: ctx.runId,
      summary: `Dépense carte de ${input.amount} $ chez ${input.merchant}`,
      payload: { txId, cardId: input.cardId, status },
    });

    return { txId, status, riskScore: 0 };
  }

  async cashout(
    inputOrAgent:
      | { agentCode: string; customerId: string; amount: number }
      | string,
    inputOrCtx:
      | { customerId: string; amount: number }
      | RedCallContext,
    maybeCtx?: RedCallContext,
  ): Promise<TxOutcome> {
    let agentCode: string;
    let input: { customerId: string; amount: number };
    let ctx: RedCallContext;

    if (typeof inputOrAgent === 'string') {
      agentCode = inputOrAgent;
      input = inputOrCtx as { customerId: string; amount: number };
      ctx = maybeCtx ?? { shield: false, runId: 'manual', isFraud: true };
    } else {
      agentCode = inputOrAgent.agentCode;
      input = {
        customerId: inputOrAgent.customerId,
        amount: inputOrAgent.amount,
      };
      ctx = inputOrCtx as RedCallContext;
    }

    const customer = this.customers.get(input.customerId);
    if (!customer) throw new Error(`Customer not found: ${input.customerId}`);

    const txId = `tx-${this.seq++}`;
    const status: TxOutcome['status'] = ctx.shield ? 'PENDING' : 'COMPLETED';
    const zone = AGENT_ZONES[agentCode] ?? 'INCONNU';
    const zoneGroup = AGENT_ZONE_GROUPS[agentCode] ?? agentCode;

    if (status === 'COMPLETED') {
      customer.balance -= input.amount;
      const float = this.agentFloats.get(agentCode) ?? 5000;
      this.agentFloats.set(agentCode, float - input.amount);
    }

    this.transactions.push({
      id: txId,
      type: 'CASHOUT',
      customerId: input.customerId,
      agentCode,
      zone,
      zoneGroup,
      amount: input.amount,
      status,
      riskScore: 0,
      isFraud: ctx.isFraud,
      scenarioRunId: ctx.runId,
      createdAt: Date.now(),
    });

    await this.eventBus.emit({
      type: 'CASHOUT_REQUESTED',
      actor: ctx.isFraud ? 'RED' : 'SYSTEM',
      scenarioRunId: ctx.runId,
      summary: `Retrait de ${input.amount} $ chez ${agentCode}`,
      payload: {
        txId,
        agentCode,
        code: agentCode,
        amount: input.amount,
        zone,
        status,
      },
    });

    return { txId, status, riskScore: 0 };
  }

  private applyTransferBalances(
    sender: MockCustomer,
    toPhone: string,
    amount: number,
  ): void {
    sender.balance -= amount;
    sender.beneficiaries.add(toPhone);
    for (const c of this.customers.values()) {
      if (c.phone === toPhone) {
        c.balance += amount;
        break;
      }
    }
  }
}

export class MockFraudLearningPort implements FraudLearningPort {
  private readonly api: MockIllicoApi;
  public readonly blueNotifications: Array<{
    runId: string;
    passedFrauds: PassedFraudTx[];
    availableMetrics: readonly string[];
  }> = [];

  constructor(api: MockIllicoApi) {
    this.api = api;
  }

  async getPassedFrauds(runId: string): Promise<PassedFraudTx[]> {
    const runTxs = this.api.transactions.filter(
      (t) => t.scenarioRunId === runId,
    );
    const passed = runTxs.filter(
      (t) => t.isFraud && t.status === 'COMPLETED' && t.type !== 'CASHIN',
    );

    return passed.map((t) => {
      const customer = this.api.customers.get(t.customerId);
      const incoming = runTxs.filter(
        (other) =>
          other.type === 'TRANSFER' &&
          other.toPhone === customer?.phone &&
          other.createdAt <= t.createdAt,
      );
      const senders = new Set(incoming.map((other) => other.customerId));
      const inflow = incoming.reduce((acc, other) => acc + other.amount, 0);
      const outgoing = runTxs
        .filter(
          (other) =>
            other.customerId === t.customerId &&
            (other.type === 'TRANSFER' || other.type === 'CASHOUT') &&
            other.createdAt <= t.createdAt,
        )
        .reduce((acc, other) => acc + other.amount, 0);

      const accountAgeHours = customer
        ? Math.max(0, (t.createdAt - customer.createdAt) / 3600000)
        : 0;
      const rebindAgeHours =
        customer?.rebindAt !== undefined
          ? Math.max(0, (t.createdAt - customer.rebindAt) / 3600000)
          : 999999;
      const passthroughRatio =
        inflow > 0 ? Math.min(1, outgoing / inflow) : 0;
      const inflowRatio =
        customer && customer.avgInflow > 0 ? inflow / customer.avgInflow : 0;

      return {
        txId: t.id,
        type: t.type,
        customerId: t.customerId,
        amount: t.amount,
        toPhone: t.toPhone,
        metrics: {
          // Métriques v2 (§8.2)
          rebind_age_hours: rebindAgeHours,
          account_age_hours: accountAgeHours,
          passthrough_ratio_24h: passthroughRatio,
          distinct_senders_24h: senders.size,
          inflow_ratio_avg_24h: inflowRatio,
          cluster_size: this.computeClusterSize(runId, t.customerId),
          sync_cashout_accounts_2h: this.computeSyncCashouts(runId, t.customerId),
          amount: t.amount,
          // Métriques legacy v1 conservées
          sim_swap_48h: this.api.simSwaps.size > 0,
          sum_out_30min: runTxs
            .filter(
              (other) =>
                other.customerId === t.customerId &&
                other.type === 'TRANSFER' &&
                other.createdAt <= t.createdAt,
            )
            .reduce((acc, other) => acc + other.amount, 0),
        },
      };
    });
  }

  private computeClusterSize(runId: string, customerId: string): number {
    const runTxs = this.api.transactions.filter(
      (t) => t.scenarioRunId === runId && t.type === 'TRANSFER',
    );
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      if (!parent.has(x)) parent.set(x, x);
      const p = parent.get(x)!;
      if (p === x) return x;
      const root = find(p);
      parent.set(x, root);
      return root;
    };
    const union = (a: string, b: string) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    };

    find(customerId);
    for (const t of runTxs) {
      const sender = this.api.customers.get(t.customerId);
      if (!sender || sender.role === 'VICTIM') continue;
      let recipientId: string | undefined;
      for (const c of this.api.customers.values()) {
        if (c.phone === t.toPhone) {
          recipientId = c.id;
          break;
        }
      }
      if (!recipientId) continue;
      const recipient = this.api.customers.get(recipientId);
      if (!recipient || recipient.role === 'VICTIM') continue;
      union(sender.id, recipientId);
    }

    const root = find(customerId);
    let count = 0;
    for (const id of parent.keys()) {
      if (find(id) === root) count++;
    }
    return count;
  }

  private computeSyncCashouts(runId: string, customerId: string): number {
    const cashouts = this.api.transactions.filter(
      (t) =>
        t.scenarioRunId === runId &&
        t.type === 'CASHOUT' &&
        t.status === 'COMPLETED',
    );
    const own = cashouts.filter((t) => t.customerId === customerId);
    if (own.length === 0) return 0;

    const groups = new Set(own.map((t) => t.zoneGroup ?? t.agentCode ?? ''));
    const accounts = new Set<string>();
    for (const tx of cashouts) {
      const group = tx.zoneGroup ?? tx.agentCode ?? '';
      if (!groups.has(group)) continue;
      const withinWindow = own.some(
        (mine) => Math.abs(mine.createdAt - tx.createdAt) <= 2 * 3600 * 1000,
      );
      if (withinWindow) accounts.add(tx.customerId);
    }
    return accounts.size;
  }

  async notifyBlueAgent(input: {
    runId: string;
    passedFrauds: PassedFraudTx[];
    availableMetrics: readonly string[];
  }): Promise<{ proposedRuleId?: string; proposedRule?: ProposedRule }> {
    this.blueNotifications.push({
      runId: input.runId,
      passedFrauds: input.passedFrauds,
      availableMetrics: input.availableMetrics,
    });
    const proposedRule: ProposedRule = {
      id: 'L1',
      label:
        "Retraits synchronisés dans une même zone avec l'argent d'expéditeurs jamais vus",
      metric: 'sync_cashout_accounts_2h',
      op: '>=',
      value: 3,
      when: [],
      weight: 60,
    };
    return { proposedRuleId: 'L1', proposedRule };
  }
}
