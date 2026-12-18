export type Actor = 'RED' | 'SYSTEM' | 'BLUE' | 'GUARDIAN' | 'HUMAN';

export type EventType =
  | 'SIM_SWAPPED'
  | 'OTP_REQUESTED'
  | 'OTP_VERIFIED'
  | 'NEW_DEVICE_LOGIN'
  | 'ACCOUNT_CREATED'
  | 'DEVICE_REBOUND'
  | 'TRANSFER_REQUESTED'
  | 'CARD_CREATED'
  | 'CARD_SPEND_REQUESTED'
  | 'CASHOUT_REQUESTED'
  | 'RISK_EVALUATED'
  | 'TX_COMPLETED'
  | 'TX_HELD'
  | 'TX_BLOCKED'
  | 'CLUSTER_DETECTED'
  | 'ALERT_RAISED'
  | 'BLUE_DECISION'
  | 'ACTION_PENDING_APPROVAL'
  | 'ACTION_APPROVED'
  | 'ACTION_REJECTED'
  | 'CLUSTER_FROZEN'
  | 'AGENT_FLOAT_SUSPENDED'
  | 'GUARDIAN_NOTIFIED'
  | 'FIELD_AGENT_RESPONDED'
  | 'CUSTOMER_RESPONDED'
  | 'RULE_PROPOSED'
  | 'RULE_ACTIVATED'
  | 'SCENARIO_STARTED'
  | 'SCENARIO_PHASE'
  | 'SCENARIO_ENDED';

export interface MkEvent {
  id: string;
  type: EventType;
  actor: Actor;
  scenarioRunId?: string;
  summary: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface RiskResult {
  score: number; // 0-100
  reasons: { ruleId: string; label: string; weight: number }[];
  decision: 'ALLOW' | 'VERIFY' | 'HOLD';
}

export interface GraphNode {
  id: string;
  kind: 'VICTIM' | 'MULE' | 'LENT' | 'CUSTOMER' | 'DEVICE' | 'AGENT';
  label: string;
  flagged: boolean;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: 'TRANSFER' | 'USES_DEVICE' | 'CASHOUT';
  amount?: number;
}
