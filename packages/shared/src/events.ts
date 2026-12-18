// Contrat commun MOKENGELI v2 (spec §6.1). Toute modification doit être validée par les 5 membres.
export type Actor = 'RED' | 'SYSTEM' | 'BLUE' | 'GUARDIAN' | 'HUMAN';

export type EventType =
  | 'ACCOUNT_CREATED' | 'DEVICE_REBOUND' | 'TRANSFER_REQUESTED' | 'CASHOUT_REQUESTED'
  | 'RISK_EVALUATED' | 'TX_COMPLETED' | 'TX_HELD' | 'TX_BLOCKED'
  | 'CLUSTER_DETECTED' | 'ALERT_RAISED' | 'BLUE_DECISION'
  | 'ACTION_PENDING_APPROVAL' | 'ACTION_APPROVED' | 'ACTION_REJECTED'
  | 'CLUSTER_FROZEN' | 'AGENT_FLOAT_SUSPENDED'
  | 'GUARDIAN_NOTIFIED' | 'FIELD_AGENT_RESPONDED' | 'CUSTOMER_RESPONDED'
  | 'RULE_PROPOSED' | 'RULE_ACTIVATED'
  | 'SCENARIO_STARTED' | 'SCENARIO_PHASE' | 'SCENARIO_ENDED'
  // ajouts « politique » (à valider par l'équipe)
  | 'ACTION_EXECUTED' | 'ACTION_ROLLED_BACK' | 'ALERT_ESCALATED'
  | 'POLICY_UPLOADED' | 'PLAYBOOK_PROPOSED' | 'PLAYBOOK_ACTIVATED' | 'PLAYBOOK_DISABLED'
  | 'DEVICE_FLAGGED' | 'SCAM_CHECK_SENT' | 'TRANSFER_CAPPED' | 'INCIDENT_REPORT';

export interface MkEvent {
  id: string;
  type: EventType;
  actor: Actor;
  summary: string; // texte court (FR) pour la chronologie
  payload: Record<string, any>;
  scenarioRunId?: string;
  createdAt: string;
}

export interface RiskResult {
  score: number;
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
  blocked?: boolean; // ajout : retrait bloqué ou en attente (pointillés)
}
