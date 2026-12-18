// Gabarits du Gardien et de l'agent Bleu (fallback). 3 lignes maximum, pas de lien, jamais de code ni mot de passe.
import { money } from '../util';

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
