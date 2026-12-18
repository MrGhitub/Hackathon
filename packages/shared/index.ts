export * from './events';

export type CustomerRole = 'CUSTOMER' | 'VICTIM' | 'MULE' | 'LENT';
export type CustomerStatus = 'ACTIVE' | 'FROZEN';
export type AgentStatus = 'ACTIVE' | 'SUSPENDED';
export type TransactionType = 'TRANSFER' | 'CASHOUT';
export type TransactionStatus = 'PENDING' | 'HELD' | 'COMPLETED' | 'BLOCKED';
export type AlertEntityType = 'TRANSACTION' | 'CLUSTER' | 'AGENT';
export type AlertStatus = 'OPEN' | 'RESOLVED' | 'DISMISSED';
export type PendingActionName = 'freeze_cluster' | 'suspend_agent_float' | 'activate_rule';
export type PendingActionStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type RuleSource = 'BASE' | 'LEARNED';
export type NotificationTarget = 'FIELD_AGENT' | 'CUSTOMER';
export type FieldAgentAnswer = 'REFUSED' | 'PAID_ANYWAY';
export type CustomerAnswer = 'SCAMMED' | 'LEGIT' | 'LENT' | 'NOT_RECOGNIZED';
export type ScenarioVariant = 'BASE' | 'EVASION';

export type MetricName =
  | 'rebind_age_hours'
  | 'account_age_hours'
  | 'passthrough_ratio_24h'
  | 'distinct_senders_24h'
  | 'inflow_ratio_avg_24h'
  | 'cluster_size'
  | 'sync_cashout_accounts_2h'
  | 'amount';

export type RuleOperator = '>=' | '>' | '<=' | '<' | '==' | '!=';

export interface RuleCondition {
  metric: MetricName;
  op: RuleOperator;
  value: number;
}

export interface RuleDefinition {
  metric: MetricName;
  op: RuleOperator;
  value: number;
  when?: (string | RuleCondition)[];
}

export interface BacktestResult {
  fraudCaught: number;
  totalFraud: number;
  falsePositives: number;
  totalNormal: number;
  falsePositiveRate: number;
  passed: boolean;
}
