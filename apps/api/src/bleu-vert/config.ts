// Réglages du module Bleu/Vert (ajout). Le backend de l'équipe garde ses propres seuils ;
// ceux-ci ne servent qu'aux fonctions ajoutées : niveaux de gravité, protections du Gardien, profils.
import type { PlaybookDef } from './contract';
import { money } from './util';

export const DEMO = {
  thresholds: { verify: 40, hold: 70 },
  recentAccountHours: 168, // 7 jours
  recentRebindHours: 48,
  oldAccountHours: 720, // 30 jours
  abruptInflowRatio: 5,
  syncWindowHours: 2,
  agentRecentWindowMin: 60,
  agentRecentAccounts: 3,
  /** niveau 2 : délai laissé aux ingénieurs avant que l'IA exécute seule (secondes) */
  level2DelaySec: Number(process.env.LEVEL2_DELAY_SEC ?? 60),
  /** Gardien : délai de sécurité (plafond 24 h vers un nouveau bénéficiaire), activable depuis la console */
  newPayeeCapUsd: 100,
  coolingDefault: false,
  /** Gardien : un 1er transfert vers un inconnu, juste après un appel, demande confirmation */
  scamCallWindowMin: 15,
  scamMinAmount: 100,
  scamAvgMultiple: 3,
  /** empreinte d'appareil : identifiants de téléphones émulés */
  emulatorPattern: /^(emu|emulator|sdk_gphone|generic|genymotion)/i,
  /** réputation au-dessus de laquelle un bénéficiaire est « mule probable » */
  muleReputation: 60,
  llm: { maxSteps: 8, maxTokens: 1500 },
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

export const TEMPLATES = {
  fieldAgent: (amount: number, name: string) =>
    `⚠️ MOKENGELI : retrait de ${money(amount)} pour ${name} SUSPENDU. Ne remettez pas l'argent. Demandez une pièce d'identité et contactez le support.`,
  victim: {
    fr: (phone: string, amount: number) =>
      `MOKENGELI illicocash : le numéro ${phone} à qui vous avez envoyé ${money(amount)} est signalé comme frauduleux. Avez-vous été contacté par quelqu'un qui vous promettait un gain ou se présentait comme agent Rawbank ?`,
    // Brouillon lingala : À FAIRE VALIDER par un membre qui parle lingala avant la démo.
    ln: (phone: string, amount: number) =>
      `MOKENGELI illicocash : nimero ${phone} oyo otindelaki ${money(amount)} ezali ya bayibi. Moto moko abengaki yo mpo na kolaka yo litomba to amilakisaki lokola agent ya Rawbank ?`,
  },
  lentApp: (amount: number) =>
    `MOKENGELI illicocash : votre compte a reçu ${money(amount)} de plusieurs inconnus et l'argent est ressorti aussitôt. Il est suspendu par précaution. Avez-vous fait ces opérations pour quelqu'un d'autre ?`,
  lentSms: (date: string) =>
    `Votre compte illicocash a été lié à un nouveau téléphone le ${date}. Était-ce vous ?`,
  prevention:
    "MOKENGELI illicocash : votre compte reste suspendu. Vous restez responsable des opérations faites avec votre compte, et l'argent reçu venait de victimes d'arnaques. Ne prêtez jamais votre compte.",
  hacked:
    'MOKENGELI illicocash : nous traitons votre compte comme piraté. Présentez-vous dans une agence Rawbank avec votre pièce d\'identité pour sécuriser votre accès.',
  scamCheck: (amount: number, name: string, minutes: number, repLine: string) =>
    `⚠️ Est-ce une arnaque ? Vous envoyez ${money(amount)} à ${name}, un numéro à qui vous n'avez jamais rien envoyé, ${minutes <= 1 ? 'juste après' : `${minutes} min après`} un appel. ` +
    `Rawbank ne vous demandera jamais d'envoyer de l'argent par téléphone.${repLine}`,
  cooling: (amount: number, cap: number, allowed: number) =>
    `MOKENGELI illicocash : par sécurité, les envois vers un nouveau bénéficiaire sont limités à ${money(cap)} pendant 24 h. ` +
    `Votre envoi de ${money(amount)} n'est pas passé. Vous pouvez encore envoyer ${money(allowed)} à ce numéro aujourd'hui.`,
  scamCancelled: "MOKENGELI illicocash : envoi annulé, votre argent n'a pas bougé. Si quelqu'un vous presse au téléphone, raccrochez et appelez le service client Rawbank.",
  explanation: (n: number, recent: number, old: number, victims: number, atStake: number, agent: string) =>
    `${n} comptes liés : ${recent} créés il y a moins de 7 jours et ${old} comptes anciens au comportement brutalement changé, qui se renvoient l'argent de ${victims} victimes. ` +
    `${money(atStake)} sont en jeu, retirés ou en cours de retrait chez ${agent}. ` +
    `Les retraits sont en attente ; le gel des comptes attend votre validation.`,
};

export const CHOICES = {
  FIELD_AGENT_WARNING: [
    { value: 'REFUSED', label: "J'ai refusé le retrait", tone: 'good' },
    { value: 'PAID_ANYWAY', label: "J'ai déjà payé", tone: 'bad' },
  ],
  VICTIM: [
    { value: 'SCAMMED', label: "Oui, on m'a arnaqué", tone: 'bad' },
    { value: 'LEGIT', label: "Non, c'est une opération normale", tone: 'good' },
  ],
  LENT_APP: [
    { value: 'LENT', label: "Oui, quelqu'un me l'a demandé", tone: 'bad' },
    { value: 'NOT_RECOGNIZED', label: 'Non', tone: 'good' },
  ],
  SCAM_CHECK: [
    { value: 'CANCEL_SCAM', label: "Annuler, c'est peut-être une arnaque", tone: 'good' },
    { value: 'CONFIRM', label: 'Je connais cette personne, envoyer', tone: 'bad' },
  ],
  LENT_SMS: [
    { value: 'LENT', label: "Oui, j'ai confié mon compte à quelqu'un", tone: 'bad' },
    { value: 'NOT_RECOGNIZED', label: 'Non, je ne reconnais pas ce téléphone', tone: 'good' },
  ],
} as const;

/** Choix proposés sous chaque message, selon la catégorie de notification du backend de l'équipe (+ SCAM_CHECK, ajout). */
export const CHOICES_BY_CATEGORY: Record<string, readonly { value: string; label: string; tone: string }[]> = {
  FIELD_AGENT_WARN: CHOICES.FIELD_AGENT_WARNING,
  VICTIM_WARN: CHOICES.VICTIM,
  ACCOUNT_HOLDER: CHOICES.LENT_APP,
  ACCOUNT_HOLDER_SMS: CHOICES.LENT_SMS,
  SCAM_CHECK: CHOICES.SCAM_CHECK,
};
