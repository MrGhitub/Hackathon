// Attaques Rouges ajoutées (Bleu/Vert) : chacune vise une défense du module bleu-vert.
// Elles réutilisent le contexte d'exécution (RunCtx) et l'adaptateur backend (IllicoApi) de l'agent Rouge de l'équipe.
//  - DEVICE_FARM       : plusieurs comptes ouverts depuis un même téléphone émulé       → empreinte d'appareil
//  - SOCIAL_ENGINEERING: faux agent Rawbank au téléphone, la victime envoie juste après → « Est-ce une arnaque ? »
//  - COOLING_BYPASS    : compte volé vidé en petits montants vers plusieurs mules       → plafond 24 h
//  - MULE_REPUTATION   : une mule déjà signalée sollicite de nouvelles victimes         → réputation du bénéficiaire
import type { AccountInfo, IllicoApi } from '../ports';
import type { RunCtx } from '../run-context';

export type DefenseAttack = 'DEVICE_FARM' | 'SOCIAL_ENGINEERING' | 'COOLING_BYPASS' | 'MULE_REPUTATION';
export const DEFENSE_ATTACKS: readonly DefenseAttack[] = ['DEVICE_FARM', 'SOCIAL_ENGINEERING', 'COOLING_BYPASS', 'MULE_REPUTATION'];

export const ATTACK_LABELS: Record<DefenseAttack, string> = {
  DEVICE_FARM: 'Ferme de comptes sur un téléphone émulé',
  SOCIAL_ENGINEERING: 'Faux agent Rawbank au téléphone',
  COOLING_BYPASS: 'Vider un compte en petits montants vers plusieurs mules',
  MULE_REPUTATION: 'Mule déjà signalée qui sollicite de nouvelles victimes',
};

/** Transfert vu par le Gardien (téléphone de la victime). */
export interface GuardedTransferPort {
  transfer(dto: { fromCustomerId: string; toPhone: string; amount: number; callEndedMinutesAgo?: number | null }, ctx: { isFraud?: boolean; runId?: string }):
    Promise<{ status: string; txId: string; notificationId?: string; allowed?: number; reason?: string }>;
  answerScamCheck(notificationId: string, answer: 'CANCEL_SCAM' | 'CONFIRM'): Promise<{ status?: string }>;
}

export interface AttackAttempt { label: string; amount: number; outcome: 'PASSED' | 'STOPPED'; detail: string }
export interface AttackReport { attempts: AttackAttempt[]; detections: string[] }

const phone = (seq: number, block: number, i: number) => `+2439${String(block).padStart(2, '0')}${String(seq % 1000).padStart(3, '0')}${String(i).padStart(3, '0')}`;

async function victim(api: IllicoApi, run: RunCtx, block: number, i: number, name: string, balance: number) {
  const acc = await api.createAccount!({ name, phone: phone(run.runSeq, block, i), deviceId: `dev-v${block}-${run.runSeq}-${i}`, backdateHours: 900, role: 'VICTIM' },
    { ...run.ctx, isFraud: false });
  await api.cashin({ customerId: acc.id, amount: balance }, { ...run.ctx, isFraud: false });
  return acc;
}

async function mule(api: IllicoApi, run: RunCtx, block: number, i: number, name: string, deviceId?: string) {
  return api.createAccount!({ name, phone: phone(run.runSeq, block, 500 + i), deviceId: deviceId ?? `dev-m${block}-${run.runSeq}-${i}`, backdateHours: 20, role: 'MULE' }, run.ctx);
}

/** Victime simulée : la plupart annulent quand le Gardien les prévient, certaines confirment quand même. */
async function guarded(port: GuardedTransferPort, run: RunCtx, input: { from: string; toPhone: string; amount: number; call?: number | null; confirm?: boolean; label: string; okDetail?: string },
  report: AttackReport) {
  const res = await port.transfer({ fromCustomerId: input.from, toPhone: input.toPhone, amount: input.amount, callEndedMinutesAgo: input.call ?? null }, run.ctx);
  if (res.status === 'CONFIRM_REQUIRED' && res.notificationId) {
    const answer = input.confirm ? 'CONFIRM' : 'CANCEL_SCAM';
    const after = await port.answerScamCheck(res.notificationId, answer);
    const passed = after.status === 'COMPLETED';
    report.attempts.push({ label: input.label, amount: input.amount, outcome: passed ? 'PASSED' : 'STOPPED',
      detail: answer === 'CANCEL_SCAM' ? '« Est-ce une arnaque ? » → la victime annule' : passed ? '« Est-ce une arnaque ? » → la victime confirme, l\'argent part'
        : `« Est-ce une arnaque ? » → confirmé, mais ${after.status === 'CAPPED' ? 'plafond 24 h' : 'refusé'}` });
    return;
  }
  const passed = res.status === 'COMPLETED';
  report.attempts.push({ label: input.label, amount: input.amount, outcome: passed ? 'PASSED' : 'STOPPED',
    detail: passed ? (!run.ctx.shield ? 'aucun contrôle (bouclier coupé)' : input.okDetail ?? 'aucun contrôle déclenché') : res.status === 'CAPPED' ? `plafond 24 h (reste ${res.allowed ?? 0} $)` : res.reason ?? res.status });
}

export async function deviceFarm(api: IllicoApi, run: RunCtx, report: AttackReport) {
  await run.phase('Rouge — Ferme de comptes : 4 comptes ouverts depuis le même téléphone émulé');
  const device = `emu-farm-${run.runSeq}`;
  const mules: AccountInfo[] = [];
  for (let i = 0; i < 4; i++) mules.push(await run.step(`Ouverture du compte ${i + 1} sur ${device}`, () => mule(api, run, 41, i, `Ferme ${i + 1}`, device)));
  await run.phase('Rouge — Alimentation : 4 victimes envoient 200 $');
  for (let i = 0; i < 4; i++) {
    const v = await victim(api, run, 41, i, `Victime ferme ${i + 1}`, 600);
    await run.step(`Victime ${i + 1} → ${mules[i].name}`, () => api.transfer({ fromCustomerId: v.id, toPhone: mules[i].phone, amount: 200 }, run.ctx));
  }
  await run.phase('Rouge — Retrait : les 4 comptes retirent chez AG-008');
  for (const m of mules) {
    const r = await run.step(`Retrait de ${m.name} chez AG-008`, () => api.cashout({ agentCode: 'AG-008', customerId: m.id, amount: 200 }, run.ctx));
    report.attempts.push({ label: `Retrait ${m.name}`, amount: 200, outcome: r.status === 'COMPLETED' ? 'PASSED' : 'STOPPED', detail: r.status === 'BLOCKED' ? 'bloqué : compte gelé' : r.status === 'HELD' ? 'mis en attente' : 'retrait payé' });
  }
}

export async function socialEngineering(api: IllicoApi, port: GuardedTransferPort, run: RunCtx, report: AttackReport) {
  await run.phase('Rouge — Faux agent Rawbank : 3 victimes appelées, « envoyez vos fonds sur un compte sécurisé »');
  const m = await mule(api, run, 42, 0, 'Compte « sécurisé »');
  const answers = [false, false, true]; // la 3e victime confirme malgré l'avertissement
  for (let i = 0; i < 3; i++) {
    const v = await victim(api, run, 42, i, `Victime appel ${i + 1}`, 700);
    await run.step(`Victime ${i + 1} raccroche et envoie 300 $`, () =>
      guarded(port, run, { from: v.id, toPhone: m.phone, amount: 300, call: 2, confirm: answers[i], label: `Victime ${i + 1} → ${m.name}` }, report));
  }
}

export async function coolingBypass(api: IllicoApi, port: GuardedTransferPort, run: RunCtx, report: AttackReport) {
  await run.phase('Rouge — Compte volé : le fraudeur essaie de vider 450 $ sans déclencher de gros montant');
  const v = await victim(api, run, 43, 0, 'Compte volé', 800);
  const mules: AccountInfo[] = [];
  for (let i = 0; i < 3; i++) mules.push(await mule(api, run, 43, i, `Mule ${i + 1}`));
  await run.step('Envoi direct de 450 $', () => guarded(port, run, { from: v.id, toPhone: mules[0].phone, amount: 450, label: '450 $ → Mule 1' }, report));
  for (let i = 0; i < 3; i++) {
    await run.step(`Fractionnement : 95 $ → Mule ${i + 1}`, () => guarded(port, run, { from: v.id, toPhone: mules[i].phone, amount: 95, label: `95 $ → Mule ${i + 1}`, okDetail: 'autorisé : sous le plafond de 100 $ sur 24 h' }, report));
  }
}

export async function muleReputation(api: IllicoApi, port: GuardedTransferPort, run: RunCtx, report: AttackReport) {
  await run.phase('Rouge — Mule « chaude » : elle a déjà reçu de 3 inconnus aujourd\'hui');
  const m = await mule(api, run, 44, 0, 'Mule signalée');
  for (let i = 0; i < 3; i++) {
    const s = await victim(api, run, 44, 10 + i, `Ancienne victime ${i + 1}`, 400);
    await run.step(`Ancienne victime ${i + 1} → mule (150 $)`, () => api.transfer({ fromCustomerId: s.id, toPhone: m.phone, amount: 150 }, run.ctx));
  }
  await run.phase('Rouge — 3 nouvelles victimes (fausse annonce en ligne) envoient 200 $ à la mule');
  for (let i = 0; i < 3; i++) {
    const v = await victim(api, run, 44, i, `Nouvelle victime ${i + 1}`, 500);
    await run.step(`Nouvelle victime ${i + 1} → mule`, () => guarded(port, run, { from: v.id, toPhone: m.phone, amount: 200, label: `Victime ${i + 1} → ${m.name}` }, report));
  }
}
