// Fichier de configuration unique de la démo : poids, seuils, délais.
// Réglez ici les seuils pendant la session H8 ; rien d'autre à toucher.
import type { PlaybookDef, RuleDef } from '@mokengeli/shared';

export const DEMO = {
  /** pause entre deux étapes de l'agent Rouge (ms) ; 0 dans les tests */
  stepDelayMs: Number(process.env.STEP_DELAY_MS ?? 1500),
  thresholds: { verify: 40, hold: 70 },
  recentAccountHours: 168, // 7 jours
  recentRebindHours: 48,
  oldAccountHours: 720, // 30 jours
  abruptInflowRatio: 5,
  syncWindowHours: 2,
  agentRecentWindowMin: 60,
  agentRecentAccounts: 3, // M6
  agentRiskM6: 40,
  agentRiskPaidAnyway: 30,
  suspendAfterClusterCashouts: 3,
  learnedRuleWeight: 60,
  /** niveau 2 : délai laissé aux ingénieurs avant que l'IA exécute seule (secondes) */
  level2DelaySec: Number(process.env.LEVEL2_DELAY_SEC ?? 60),
  /** Gardien : délai de sécurité (plafond 24 h vers un nouveau bénéficiaire), activable depuis le dashboard */
  newPayeeCapUsd: 100,
  coolingDefault: false,
  /** Gardien : un 1er transfert vers un inconnu, juste après un appel, demande confirmation */
  scamCallWindowMin: 15,
  scamMinAmount: 100,
  scamAvgMultiple: 3,
  /** empreinte d'appareil : identifiants de téléphones émulés */
  emulatorPattern: /^(emu|emulator|sdk_gphone|generic|genymotion)/i,
  /** gravité d'une alerte HOLD qu'aucun playbook ne couvre */
  defaultSeverity: 2,
  llm: {
    maxSteps: 8,
    maxTokens: 2000,
    /** délai max pour la variante générée par le LLM de l'agent Rouge (sinon variante de secours) */
    timeoutMs: Number(process.env.LLM_TIMEOUT_MS ?? 8000),
  },
};

interface BaseRule { id: string; label: string; weight: number; def: RuleDef }

export const BASE_RULES: BaseRule[] = [
  { id: 'M3', label: 'Compte de moins de 7 jours', weight: 10,
    def: { metric: 'account_age_hours', op: '<', value: 168, when: [] } },
  { id: 'M4', label: "Compte « de passage » : ≥ 90 % de l'argent reçu en 24 h ressort", weight: 25,
    def: { metric: 'passthrough_ratio_24h', op: '>=', value: 0.9, when: [] } },
  { id: 'M5', label: 'Au moins 3 expéditeurs différents en 24 h', weight: 15,
    def: { metric: 'distinct_senders_24h', op: '>=', value: 3, when: [] } },
  // M6 est une règle « agent de terrain » : elle alimente le score de l'agent, pas celui de la transaction.
  { id: 'M6', label: '(Agent) au moins 3 comptes de moins de 7 jours retirent chez lui en 60 min', weight: 40,
    def: { metric: 'amount', op: '>=', value: 0, when: [] } },
  { id: 'M7', label: "Le compte fait partie d'un groupe lié d'au moins 4 comptes", weight: 30,
    def: { metric: 'cluster_size', op: '>=', value: 4, when: [] } },
  { id: 'M8', label: 'Compte ancien qui reçoit en 24 h au moins 5 × sa moyenne', weight: 20,
    def: { metric: 'inflow_ratio_avg_24h', op: '>=', value: 5, when: [{ metric: 'account_age_hours', op: '>=', value: 720 }] } },
  { id: 'M9', label: 'Compte ancien re-lié à un nouveau téléphone il y a moins de 48 h', weight: 15,
    def: { metric: 'rebind_age_hours', op: '<', value: 48, when: [{ metric: 'account_age_hours', op: '>=', value: 720 }] } },
];

/** Règle proposée par défaut si le LLM ne répond pas (spec §12) */
export const FALLBACK_LEARNED_RULE = {
  label: "Retraits synchronisés dans une même zone avec l'argent d'expéditeurs jamais vus",
  def: { metric: 'sync_cashout_accounts_2h', op: '>=', value: 3, when: [] } as RuleDef,
  weight: 60,
  rationale: "Les comptes de la variante n'ont aucun lien direct, mais ils retirent tous dans la même zone, dans la même fenêtre de 2 h, avec l'argent d'expéditeurs qu'ils n'avaient jamais vus.",
};

/** Politique par défaut (chargée au démarrage et à chaque reset). Les ingénieurs peuvent en importer d'autres. */
export const DEFAULT_POLICY = {
  id: 'POL-DEFAUT',
  name: 'Politique antifraude illicocash v1 (SIMULATION)',
  text: `1. Réseau de mules. Si un compte fait partie d'un groupe lié d'au moins 4 comptes et que 90 % de l'argent reçu ressort : niveau 3. Mettre en attente les retraits, prévenir l'agent de terrain, prévenir les victimes, interroger les titulaires, geler les comptes du groupe après validation d'un ingénieur.
2. Agent ciblé. Si au moins 3 comptes d'un même groupe retirent chez le même agent : niveau 3. Suspendre le float de l'agent après validation d'un ingénieur.
3. Compte ancien au comportement brutalement changé. Compte de plus de 30 jours qui reçoit en 24 h au moins 5 fois sa moyenne : niveau 2. Mettre en attente, interroger le titulaire, geler le compte si aucun ingénieur ne décide dans le délai.
4. Compte repris sur un nouveau téléphone. Compte re-lié à un nouveau téléphone depuis moins de 48 h dont 90 % de l'argent reçu ressort : niveau 1. Mettre en attente, interroger le titulaire par SMS, geler le compte immédiatement (annulable).`,
};

export const DEFAULT_PLAYBOOKS: (PlaybookDef & { id: string })[] = [
  { id: 'PB-01', name: 'Réseau de mules', severity: 3,
    description: "Groupe lié d'au moins 4 comptes où l'argent reçu ressort aussitôt.",
    conditions: [{ metric: 'cluster_size', op: '>=', value: 4 }, { metric: 'passthrough_ratio_24h', op: '>=', value: 0.9 }],
    actions: ['hold_transactions', 'warn_field_agent', 'notify_victims', 'ask_account_holders', 'freeze_cluster'], excerpt: '§1 Réseau de mules' },
  { id: 'PB-02', name: 'Agent ciblé par un réseau', severity: 3,
    description: "Au moins 3 comptes d'un même groupe retirent chez le même agent.",
    conditions: [{ metric: 'cluster_cashouts_at_agent', op: '>=', value: 3 }, { metric: 'cluster_size', op: '>=', value: 4 }],
    actions: ['suspend_agent_float'], excerpt: '§2 Agent ciblé' },
  { id: 'PB-03', name: 'Compte ancien qui change brutalement', severity: 2,
    description: 'Compte de plus de 30 jours qui reçoit en 24 h au moins 5 fois sa moyenne.',
    conditions: [{ metric: 'inflow_ratio_avg_24h', op: '>=', value: 5 }, { metric: 'account_age_hours', op: '>=', value: 720 }],
    actions: ['hold_transactions', 'ask_account_holders', 'freeze_account'], excerpt: '§3 Compte ancien au comportement brutalement changé' },
  { id: 'PB-04', name: 'Compte repris sur un nouveau téléphone', severity: 1,
    description: "Re-lié à un nouveau téléphone depuis moins de 48 h, et l'argent reçu ressort.",
    conditions: [{ metric: 'rebind_age_hours', op: '<', value: 48 }, { metric: 'passthrough_ratio_24h', op: '>=', value: 0.9 }],
    actions: ['hold_transactions', 'ask_account_holders', 'freeze_account'], excerpt: '§4 Compte repris sur un nouveau téléphone' },
];

/** Comptes de démo pour l'écran de connexion (SIMULATION : ne jamais réutiliser ces mots de passe ailleurs). */
export const DEMO_USERS = [
  { username: 'ingenieur', password: 'mokengeli', name: "Ingénieur d'astreinte", role: 'ENGINEER' },
  { username: 'analyste', password: 'mokengeli', name: 'Analyste fraude', role: 'ANALYST' },
];
