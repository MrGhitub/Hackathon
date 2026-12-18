// Contrat « politique de sécurité → playbooks » (ajout, à valider par l'équipe).
import { METRICS, OPS, METRIC_LABELS, test, type Condition, type Features } from './rules';

/** Niveau de gravité = autonomie de l'IA.
 *  1 : l'IA agit seule (action réversible, annulable par un ingénieur).
 *  2 : l'IA agit seule si aucun ingénieur ne décide avant le délai.
 *  3 : l'IA n'exécute rien de lourd : l'alerte est relayée aux ingénieurs, qui décident. */
export type Severity = 1 | 2 | 3;

/** Liste fermée des actions qu'un playbook peut demander. */
export const PLAYBOOK_ACTIONS = [
  'hold_transactions', 'warn_field_agent', 'notify_victims', 'ask_account_holders',
  'freeze_account', 'freeze_cluster', 'suspend_agent_float',
] as const;
export type PlaybookAction = (typeof PLAYBOOK_ACTIONS)[number];

/** Actions légères : toujours exécutées tout de suite, quel que soit le niveau (protection immédiate). */
export const LIGHT_ACTIONS: PlaybookAction[] = ['hold_transactions', 'warn_field_agent', 'notify_victims', 'ask_account_holders'];

export const ACTION_LABELS: Record<string, string> = {
  hold_transactions: 'Mettre les retraits en attente',
  warn_field_agent: "Prévenir l'agent de terrain",
  notify_victims: 'Prévenir les victimes',
  ask_account_holders: 'Interroger les titulaires des comptes anciens',
  freeze_account: 'Geler le compte',
  freeze_cluster: 'Geler les comptes du groupe',
  suspend_agent_float: "Suspendre le float de l'agent",
  activate_rule: 'Activer la règle proposée',
};

export interface PlaybookDef {
  name: string;
  description: string;
  severity: Severity;
  conditions: Condition[]; // toutes doivent être vraies
  actions: PlaybookAction[];
  excerpt?: string; // passage de la politique d'où vient le playbook
}

export function matchesAll(conds: Condition[], f: Features) {
  return conds.length > 0 && conds.every((c) => test(c, f));
}

export function validatePlaybook(x: any): PlaybookDef | null {
  if (!x || typeof x.name !== 'string' || !x.name.trim()) return null;
  const sev = Number(x.severity);
  if (![1, 2, 3].includes(sev)) return null;
  const conds = Array.isArray(x.conditions) ? x.conditions : [];
  const ok = (c: any) => c && METRICS.includes(c.metric) && OPS.includes(c.op) && typeof c.value === 'number' && Number.isFinite(c.value);
  if (!conds.length || !conds.every(ok)) return null;
  const actions = (Array.isArray(x.actions) ? x.actions : []).filter((a: any) => PLAYBOOK_ACTIONS.includes(a));
  if (!actions.length) return null;
  return {
    name: x.name.trim().slice(0, 80), description: String(x.description ?? '').slice(0, 300), severity: sev as Severity,
    conditions: conds.map((c: any) => ({ metric: c.metric, op: c.op, value: c.value })),
    actions: [...new Set(actions)] as PlaybookAction[], excerpt: x.excerpt ? String(x.excerpt).slice(0, 400) : undefined,
  };
}

export function describeConditions(conds: Condition[]) {
  return conds.map((c) => `${METRIC_LABELS[c.metric]} ${c.op} ${c.value}`).join(' et ');
}
