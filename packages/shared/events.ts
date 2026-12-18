export type Actor = 'RED' | 'SYSTEM' | 'BLUE' | 'GUARDIAN' | 'HUMAN';

export type EventType =
  | 'ACCOUNT_CREATED'
  | 'DEVICE_REBOUND'
  | 'TRANSFER_REQUESTED'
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
  summary: string;
  payload: Record<string, any>;
  scenarioRunId?: string;
  createdAt: string;
}

export interface RiskReason {
  ruleId: string;
  label: string;
  weight: number;
}

export interface RiskResult {
  score: number;
  reasons: RiskReason[];
  decision: 'ALLOW' | 'VERIFY' | 'HOLD';
}

export interface GraphNode {
  id: string;
  kind: 'VICTIM' | 'MULE' | 'LENT' | 'CUSTOMER' | 'DEVICE' | 'AGENT';
  label: string;
  flagged: boolean;
  status?: string;
  phone?: string;
  balance?: number;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: 'TRANSFER' | 'USES_DEVICE' | 'CASHOUT';
  amount?: number;
  status?: string;
}
