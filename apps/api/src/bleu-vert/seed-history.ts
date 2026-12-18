// Historique de démonstration (100 % fictif) : plus de clients, d'agents, d'opérations, et quelques incidents passés
// déjà traités, pour voir la console avec des données. Désactivé par SEED_HISTORY=false (les tests partent d'une base minimale).
import type { PrismaClient } from '@prisma/client';
import { hoursAgo } from './util';

let s = 7;
const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
const between = (a: number, b: number) => Math.round(a + rnd() * (b - a));
const pick = <T,>(xs: readonly T[]) => xs[between(0, xs.length - 1)];
const DAY = 24;
const FIRST = ['Arsène', 'Blandine', 'Cédric', 'Dorcas', 'Emmanuel', 'Félicité', 'Glody', 'Hortense', 'Ilunga', 'Jeanne', 'Kalala', 'Laetitia', 'Mbuyi', 'Nathalie',
  'Orphée', 'Prisca', 'Rachel', 'Serge', 'Thérèse', 'Ursule', 'Vianney', 'Winnie', 'Yannick', 'Zoé', 'Bienvenu', 'Carine', 'Dady', 'Esther', 'Fiston', 'Gloire',
  'Hervé', 'Irène', 'Jérémie', 'Lucie', 'Merveille', 'Nono', 'Pitshou', 'Rosette', 'Steve', 'Trésor'];
const LAST = 'ABCDEFGKLMNSTW';

export const historyEnabled = () => process.env.SEED_HISTORY !== 'false';

export async function seedHistory(prisma: PrismaClient) {
  s = 7;
  const agents = [
    { code: 'AG-004', name: 'Bandalungwa', zone: 'FUNA' }, { code: 'AG-005', name: 'Kintambo', zone: 'LUKUNGA' }, { code: 'AG-006', name: 'Lemba', zone: 'MONT-AMBA' },
    { code: 'AG-010', name: 'Kingasani', zone: 'TSHANGU' }, { code: 'AG-011', name: 'Ngaliema', zone: 'LUKUNGA' }, { code: 'AG-012', name: 'Kalamu', zone: 'FUNA' },
    { code: 'AG-013', name: 'Ngaba', zone: 'MONT-AMBA' }, { code: 'AG-014', name: 'Barumbu', zone: 'LUKUNGA' },
  ];
  await prisma.fieldAgent.createMany({ data: agents.map((a) => ({ ...a, float: between(3000, 9000) })) });
  const quiet = ['AG-001', 'AG-002', 'AG-003', 'AG-004', 'AG-006', 'AG-011', 'AG-012', 'AG-013', 'AG-014'];

  // 40 clients ordinaires de plus, avec 90 jours d'habitudes
  const ids: string[] = [];
  for (let i = 0; i < FIRST.length; i++) {
    const id = `cust-h${String(i + 1).padStart(2, '0')}`;
    const ageH = between(60, 900) * DAY;
    await prisma.customer.create({ data: { id, name: `${FIRST[i]} ${LAST[i % LAST.length]}.`, phone: `+24381001${String(i).padStart(4, '0')}`, balance: between(60, 900),
      avgInflow: between(20, 90), createdAt: hoursAgo(ageH), devices: { create: { deviceId: `dev-h${i + 1}`, firstSeen: hoursAgo(ageH) } } } });
    ids.push(id);
  }
  const phone = new Map((await prisma.customer.findMany({ where: { id: { in: ids } } })).map((c) => [c.id, c.phone]));
  const rows: any[] = [];
  for (const id of ids) {
    const agent = pick(quiet), base = between(20, 70), friends = [pick(ids), pick(ids)].filter((x) => x !== id);
    for (let k = 0; k < between(6, 12); k++)
      rows.push({ type: 'CASHOUT', customerId: id, agentCode: agent, amount: base + between(-10, 10), status: 'COMPLETED', createdAt: hoursAgo(between(2, 90) * DAY + between(0, 10)) });
    for (let k = 0; k < between(3, 8); k++) {
      const to = pick(friends.length ? friends : ids); if (to === id) continue;
      rows.push({ type: 'TRANSFER', customerId: id, toCustomerId: to, toPhone: phone.get(to), amount: between(5, 60), status: 'COMPLETED', createdAt: hoursAgo(between(2, 90) * DAY) });
    }
  }
  await prisma.transaction.createMany({ data: rows }); // une seule requête : la remise à zéro reste rapide

  // ---- incidents passés, déjà traités ----
  const ev = (type: string, actor: string, summary: string, at: Date, payload: object = {}) =>
    prisma.event.create({ data: { type, actor, summary, payload: JSON.stringify(payload), createdAt: at } });
  const log = (alertId: string, d: { name: string; args: object; level: number; mode: string; actor: string; summary: string; at: Date; playbookId?: string; undo?: object | null; rolled?: string }) =>
    prisma.actionLog.create({ data: { alertId, playbookId: d.playbookId ?? null, name: d.name, args: JSON.stringify(d.args), level: d.level, mode: d.mode, actor: d.actor, summary: d.summary,
      undo: d.undo === null ? null : JSON.stringify(d.undo ?? {}), status: d.rolled ? 'ROLLED_BACK' : 'DONE', rolledBackAt: d.rolled ? new Date(d.at.getTime() + 3 * 3600e3) : null,
      rollbackNote: d.rolled ?? null, createdAt: d.at } });
  const reason = (ruleId: string, label: string, weight: number) => ({ ruleId, label, weight });

  // 1) réseau de 4 mules démantelé il y a 12 jours (AG-005)
  const t1 = hoursAgo(12 * DAY);
  const mules = ['Kevin T.', 'Ruth M.', 'Junior B.', 'Sandra K.'].map((n, i) => ({ id: `hist-mule-${i + 1}`, name: n }));
  const hv = ['Marie-Claire N.', 'Augustin P.', 'Odette L.'].map((n, i) => ({ id: `hist-victim-${i + 1}`, name: n }));
  for (const [i, m] of mules.entries()) await prisma.customer.create({ data: { id: m.id, name: m.name, phone: `+24384100000${i}`, balance: 0, role: 'MULE', status: 'FROZEN',
    createdAt: hoursAgo(14 * DAY), devices: { create: { deviceId: 'dev-hist-shared', firstSeen: hoursAgo(14 * DAY) } } } });
  for (const [i, v] of hv.entries()) await prisma.customer.create({ data: { id: v.id, name: v.name, phone: `+24385100000${i}`, balance: between(300, 900), role: 'VICTIM',
    createdAt: hoursAgo(500 * DAY), devices: { create: { deviceId: `dev-hv${i}`, firstSeen: hoursAgo(500 * DAY) } } } });
  for (const [i, m] of mules.entries()) {
    const v = hv[i % hv.length];
    await prisma.transaction.create({ data: { type: 'TRANSFER', customerId: v.id, toCustomerId: m.id, amount: 250, status: 'COMPLETED', isFraud: true, createdAt: new Date(t1.getTime() - 40 * 60e3) } });
    await prisma.transaction.create({ data: { type: 'CASHOUT', customerId: m.id, agentCode: 'AG-005', amount: 240, status: i < 3 ? 'HELD' : 'COMPLETED', isFraud: true, createdAt: new Date(t1.getTime() - (10 - i) * 60e3) } });
  }
  const a1 = await prisma.alert.create({ data: { entityType: 'TRANSACTION', entityId: 'hist-net-1', clusterIds: JSON.stringify(mules.map((m) => m.id)), score: 85, severity: 3, escalated: true,
    status: 'RESOLVED', playbooks: JSON.stringify(['PB-01']), createdAt: t1,
    reasons: JSON.stringify([reason('M3', 'Compte de moins de 7 jours', 10), reason('M4', 'Compte « de passage »', 25), reason('M5', 'Au moins 3 expéditeurs différents en 24 h', 15), reason('M7', 'Groupe lié de 4 comptes', 30), reason('M6', '(Agent) 3 comptes neufs retirent chez AG-005 en 60 min', 40)]),
    explanation: '4 comptes ouverts le même jour sur un seul téléphone ont reçu l’argent de 3 victimes, puis l’ont retiré en moins d’une heure chez AG-005. Réseau gelé après validation d’un ingénieur ; 720 $ retenus, 240 $ sortis.' } });
  await log(a1.id, { name: 'hold_transactions', args: { count: 3 }, level: 1, mode: 'AUTO', actor: 'BLUE', summary: '3 retraits retenus chez AG-005', at: new Date(t1.getTime() + 2e3), playbookId: 'PB-01' });
  await log(a1.id, { name: 'freeze_cluster', args: { customerIds: mules.map((m) => m.id) }, level: 3, mode: 'APPROVED', actor: 'HUMAN', summary: 'Réseau de 4 comptes gelé', at: new Date(t1.getTime() + 6 * 60e3), playbookId: 'PB-01' });
  await log(a1.id, { name: 'suspend_agent', args: { code: 'AG-005' }, level: 3, mode: 'APPROVED', actor: 'HUMAN', summary: 'Agent AG-005 suspendu', at: new Date(t1.getTime() + 7 * 60e3), rolled: 'Agent coopératif : complice non avéré, réactivé après entretien' });
  await log(a1.id, { name: 'notify_victims', args: { count: 3 }, level: 1, mode: 'AUTO', actor: 'BLUE', summary: '3 victimes prévenues par SMS', at: new Date(t1.getTime() + 8 * 60e3), undo: null });
  await ev('SCENARIO_STARTED', 'SYSTEM', 'Activité réelle observée (historique)', new Date(t1.getTime() - 50 * 60e3));
  await ev('ALERT_RAISED', 'SYSTEM', `Réseau de 4 comptes autour de AG-005 (${mules.map((m) => m.name).join(', ')})`, t1, { alertId: a1.id });
  await ev('ACTION_EXECUTED', 'HUMAN', `Réseau gelé : ${mules.map((m) => m.name).join(', ')}`, new Date(t1.getTime() + 6 * 60e3), { alertId: a1.id });
  await ev('ACTION_ROLLED_BACK', 'HUMAN', 'AG-005 réactivé après entretien', new Date(t1.getTime() + 3 * 3600e3), { alertId: a1.id });

  // 2) agent de Kingasani : cash remis malgré l'alerte, il y a 6 jours
  const t2 = hoursAgo(6 * DAY);
  const a2 = await prisma.alert.create({ data: { entityType: 'AGENT', entityId: 'AG-010', clusterIds: '[]', score: 70, severity: 3, escalated: true, status: 'RESOLVED', createdAt: t2,
    reasons: JSON.stringify([reason('M6', '(Agent) 3 comptes neufs retirent chez lui en 60 min', 40), reason('GARDIEN', 'Cash remis après l’alerte', 30)]),
    explanation: 'AG-010 a remis 180 $ à un compte de 2 jours malgré l’avertissement sur son terminal. Rappel de procédure envoyé, pas de suspension.' } });
  await log(a2.id, { name: 'warn_agent', args: { code: 'AG-010' }, level: 1, mode: 'AUTO', actor: 'BLUE', summary: 'Avertissement envoyé au terminal AG-010', at: new Date(t2.getTime() + 1e3), undo: null });
  await ev('ALERT_RAISED', 'SYSTEM', 'AG-010 : cash remis malgré l’alerte', t2, { alertId: a2.id });

  // 3) faux positif : compte ancien re-lié à un nouveau téléphone, gel annulé après appel au client (il y a 3 jours)
  const t3 = hoursAgo(3 * DAY);
  await prisma.customer.create({ data: { id: 'hist-patrick', name: 'Patrick O.', phone: '+243860000001', balance: 410, createdAt: hoursAgo(700 * DAY),
    devices: { create: [{ deviceId: 'dev-patrick-old', firstSeen: hoursAgo(700 * DAY), active: false }, { deviceId: 'dev-patrick-new', firstSeen: hoursAgo(3 * DAY + 20) }] } } });
  const a3 = await prisma.alert.create({ data: { entityType: 'TRANSACTION', entityId: 'hist-tx-3', clusterIds: JSON.stringify(['hist-patrick']), score: 45, severity: 1, status: 'RESOLVED',
    playbooks: JSON.stringify(['PB-04']), createdAt: t3,
    reasons: JSON.stringify([reason('M9', 'Compte ancien re-lié à un nouveau téléphone il y a moins de 48 h', 15), reason('M8', 'Reçoit 5 × sa moyenne en 24 h', 20)]),
    explanation: 'Patrick O. a changé de téléphone puis reçu un salaire inhabituel. Gel automatique (niveau 1), annulé par un ingénieur après appel : téléphone neuf confirmé.' } });
  await log(a3.id, { name: 'freeze_account', args: { customerId: 'hist-patrick' }, level: 1, mode: 'AUTO', actor: 'BLUE', summary: 'Compte de Patrick O. gelé', at: new Date(t3.getTime() + 1e3), playbookId: 'PB-04', rolled: 'Faux positif confirmé avec le client (nouveau téléphone)' });
  await ev('ALERT_RAISED', 'SYSTEM', 'Opération inhabituelle de Patrick O.', t3, { alertId: a3.id });

  // 4) émulateur détecté à l'ouverture d'un compte (il y a 2 jours)
  const t4 = hoursAgo(2 * DAY);
  await prisma.customer.create({ data: { id: 'hist-emu', name: 'Compte test X.', phone: '+243860000002', balance: 0, status: 'FROZEN', createdAt: t4,
    devices: { create: { deviceId: 'emu-sdk-77', firstSeen: t4 } } } });
  const a4 = await prisma.alert.create({ data: { entityType: 'DEVICE', entityId: 'hist-emu', clusterIds: JSON.stringify(['hist-emu']), score: 0, severity: 2, status: 'RESOLVED', createdAt: t4,
    reasons: JSON.stringify([reason('EMULATEUR', 'Téléphone émulé (emu-sdk-77) : pas un vrai téléphone', 0)]),
    explanation: 'Compte ouvert depuis un émulateur Android. Gelé après le délai de niveau 2 sans réponse d’un ingénieur.' } });
  await log(a4.id, { name: 'freeze_account', args: { customerId: 'hist-emu' }, level: 2, mode: 'AFTER_DELAY', actor: 'BLUE', summary: 'Compte « Compte test X. » gelé', at: new Date(t4.getTime() + 60e3) });
  await ev('DEVICE_FLAGGED', 'BLUE', 'Empreinte d’appareil : émulateur emu-sdk-77', t4, { alertId: a4.id });

  // 5) signal faible encore ouvert (hier) : à regarder par un analyste
  const t5 = hoursAgo(20);
  const a5 = await prisma.alert.create({ data: { entityType: 'TRANSACTION', entityId: 'hist-tx-5', clusterIds: JSON.stringify([ids[4]]), score: 35, severity: 1, status: 'OPEN', createdAt: t5,
    reasons: JSON.stringify([reason('M5', 'Au moins 3 expéditeurs différents en 24 h', 15), reason('M8', 'Reçoit 5 × sa moyenne en 24 h', 20)]),
    explanation: `${FIRST[4]} ${LAST[4]}. a reçu de l’argent de 4 personnes hier (cotisation familiale probable). Aucune action lourde : surveillance renforcée.` } });
  await ev('ALERT_RAISED', 'SYSTEM', `Réception inhabituelle chez ${FIRST[4]} ${LAST[4]}.`, t5, { alertId: a5.id });
}
