import type { MkEvent } from '@mokengeli/shared';

export type RedVariant = 'BASE' | 'EVASION';

export type ScenarioName =
  | RedVariant
  | 'A'
  | 'B'
  | 'A_VARIANT'
  | 'MONEY_LAUNDERING';

export interface RedCallContext {
  shield: boolean;
  runId: string;
  isFraud: boolean;
  /**
   * Dans le prototypage v2, seuls les retraits sont évalués par le RiskEngine :
   * les transferts sont enregistrés (COMPLETED) pour alimenter le graphe même bouclier ON.
   */
  transferAlwaysCompleted?: boolean;
}

export interface AccountInfo {
  id: string;
  customerId: string;
  name: string;
  phone: string;
  deviceId?: string;
  role: string;
  balance: number;
  createdAt: string;
}

export interface TxOutcome {
  txId: string;
  status: 'PENDING' | 'HELD' | 'COMPLETED' | 'BLOCKED';
  riskScore?: number;
}

/**
 * Contrat d'accès aux services IllicoModule / Risk / Events / Blue.
 * Implémenté en production par l'adaptateur NestJS direct (`backend-adapter.ts`)
 * et en tests autonomes par `MockIllicoApi`.
 */
export interface IllicoApi {
  simSwap(phone: string, ctx: RedCallContext): Promise<void>;
  otpRequest(phone: string, ctx: RedCallContext): Promise<{ otp: string }>;
  otpVerify(
    phone: string,
    otp: string,
    deviceId: string,
    ctx: RedCallContext,
  ): Promise<{ customerId: string }>;
  onboarding(
    input: {
      name: string;
      phone: string;
      email: string;
      selfieHash: string;
      deviceId: string;
    },
    ctx: RedCallContext,
  ): Promise<{ customerId: string }>;
  /**
   * API v2 (§11.1) : création de compte avec rôle de vérité terrain et date passée.
   */
  createAccount?(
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
  ): Promise<AccountInfo>;
  /**
   * Marque le rôle de vérité terrain (jamais lu par le RiskEngine).
   */
  markRole?(
    input: { customerId: string; role: 'CUSTOMER' | 'VICTIM' | 'MULE' | 'LENT' },
    ctx?: RedCallContext,
  ): Promise<AccountInfo>;
  /**
   * Re-lie un compte à un nouveau téléphone (désactive l'ancien).
   */
  rebind?(
    input: {
      customerId: string;
      deviceId: string;
      backdateHours?: number;
      markRole?: 'CUSTOMER' | 'VICTIM' | 'MULE' | 'LENT';
    },
    ctx?: RedCallContext,
  ): Promise<AccountInfo>;
  getAccount?(customerId: string): Promise<AccountInfo>;
  cashin(
    input: { customerId: string; amount: number },
    ctx: RedCallContext,
  ): Promise<TxOutcome>;
  transfer(
    input: {
      fromCustomerId?: string;
      from?: string;
      toPhone: string;
      amount: number;
      deviceId?: string;
    },
    ctx: RedCallContext,
  ): Promise<TxOutcome>;
  createCard(
    input: { customerId: string; deviceId: string },
    ctx: RedCallContext,
  ): Promise<{ cardId: string }>;
  spendCard(
    input: { cardId: string; amount: number; merchant: string },
    ctx: RedCallContext,
  ): Promise<TxOutcome>;
  cashout(
    input:
      | { agentCode: string; customerId: string; amount: number }
      | string,
    inputOrCtx?:
      | { customerId: string; amount: number }
      | RedCallContext,
    maybeCtx?: RedCallContext,
  ): Promise<TxOutcome>;
  getVictimId(phone: string): Promise<string>;
  getCustomerBalance(customerId: string): Promise<number>;
  ensureAgedDevice?(
    customerId: string,
    deviceId: string,
    ageHours: number,
  ): Promise<void>;
}

export interface EventBus {
  emit(event: Omit<MkEvent, 'id' | 'createdAt'>): Promise<MkEvent>;
}

export interface LlmClient {
  complete(input: {
    system: string;
    prompt: string;
    timeoutMs?: number;
  }): Promise<string>;
}

export interface PassedFraudTx {
  txId: string;
  type: string;
  customerId: string;
  amount: number;
  toPhone?: string;
  metrics: Record<string, number | boolean>;
}

export interface ProposedRule {
  id?: string;
  label?: string;
  metric?: string;
  op?: '>=' | '>' | '<=' | '<' | '==' | '!=';
  value?: number;
  when?: unknown[];
  weight?: number;
  definition?: Record<string, any>;
  source?: string;
  active?: boolean;
  backtest?: Record<string, any>;
}

export interface FraudLearningPort {
  getPassedFrauds(runId: string): Promise<PassedFraudTx[]>;
  notifyBlueAgent(input: {
    runId: string;
    passedFrauds: PassedFraudTx[];
    availableMetrics: readonly string[];
  }): Promise<{ proposedRuleId?: string; proposedRule?: ProposedRule }>;
}

/**
 * Métriques disponibles v2 (§8.2) + métriques historiques v1 conservées
 * pour la rétro-compatibilité des scénarios A/B/A_VARIANT.
 */
export const AVAILABLE_METRICS = [
  'rebind_age_hours',
  'account_age_hours',
  'passthrough_ratio_24h',
  'distinct_senders_24h',
  'inflow_ratio_avg_24h',
  'cluster_size',
  'sync_cashout_accounts_2h',
  'amount',
  // Métriques v1 (legacy)
  'sim_swap_48h',
  'device_age_hours',
  'new_beneficiary',
  'amount_ratio_avg',
  'minutes_since_card_created',
  'minutes_since_new_device',
  'selfie_shared_count',
  'sum_out_30min',
  'count_out_30min',
  'agent_recent_accounts_60min',
] as const;

export type MetricName = (typeof AVAILABLE_METRICS)[number];
