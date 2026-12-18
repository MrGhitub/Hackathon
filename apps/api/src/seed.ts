// Données de test MOKENGELI v2 (spec §7.2). 100 % fictives.
import type { PrismaClient } from '@prisma/client';
import { BASE_RULES, DEFAULT_PLAYBOOKS, DEFAULT_POLICY } from './demo.config';
import { hoursAgo } from './util';
import { historyEnabled, seedHistory } from './seed-history';

const DAY = 24;
let s = 42;
const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
const between = (a: number, b: number) => Math.round(a + rnd() * (b - a));

const NORMAL = ['Aimé K.', 'Bénédicte M.', 'Christian L.', 'Daniella N.', 'Élie B.', 'Fanny T.', 'Gédéon M.', 'Huguette K.', 'Isaac N.',
  'Joëlle B.', 'Kevin M.', 'Lydia S.', 'Moïse K.', 'Nadège L.', 'Olivier T.'];

export async function seed(prisma: PrismaClient) {
  s = 42;
  await prisma.$transaction([
    prisma.event.deleteMany(), prisma.notification.deleteMany(), prisma.pendingAction.deleteMany(), prisma.alert.deleteMany(), prisma.actionLog.deleteMany(),
    prisma.transaction.deleteMany(), prisma.deviceLink.deleteMany(), prisma.customer.deleteMany(), prisma.fieldAgent.deleteMany(), prisma.rule.deleteMany(),
  ]);

  const agents = [
    { code: 'AG-001', name: 'Limete', zone: 'FUNA' }, { code: 'AG-002', name: 'Gombe', zone: 'LUKUNGA' }, { code: 'AG-003', name: 'Matete', zone: 'MONT-AMBA' },
    { code: 'AG-007', name: 'Masina', zone: 'TSHANGU' }, { code: 'AG-008', name: 'Kimbanseke', zone: 'TSHANGU' }, { code: 'AG-009', name: "N'djili", zone: 'TSHANGU' },
  ];
  for (const a of agents) await prisma.fieldAgent.create({ data: { ...a, float: 5000 } });

  for (const r of BASE_RULES) await prisma.rule.create({ data: { id: r.id, label: r.label, definition: JSON.stringify(r.def), weight: r.weight, source: 'BASE' } });

  // politique par défaut : restaurée à chaque reset ; les politiques importées par les ingénieurs sont conservées
  await prisma.policy.upsert({ where: { id: DEFAULT_POLICY.id }, update: { name: DEFAULT_POLICY.name, text: DEFAULT_POLICY.text },
    create: { id: DEFAULT_POLICY.id, name: DEFAULT_POLICY.name, text: DEFAULT_POLICY.text, mode: 'SEED' } });
  for (const p of DEFAULT_PLAYBOOKS) {
    const data = { policyId: DEFAULT_POLICY.id, name: p.name, description: p.description, conditions: JSON.stringify(p.conditions), severity: p.severity,
      actions: JSON.stringify(p.actions), status: 'ACTIVE', excerpt: p.excerpt ?? null };
    await prisma.playbook.upsert({ where: { id: p.id }, update: data, create: { id: p.id, ...data } });
  }

  const mk = (id: string, name: string, phone: string, ageH: number, balance: number, extra: Record<string, any> = {}) =>
    prisma.customer.create({ data: { id, name, phone, balance, createdAt: hoursAgo(ageH), ...extra,
      devices: { create: { deviceId: `dev-${id.replace(/^cust-|^victim-/, '')}`, firstSeen: hoursAgo(ageH) } } } });

  const normals: string[] = [];
  for (let i = 0; i < NORMAL.length; i++) {
    const id = `cust-${String(i + 1).padStart(2, '0')}`;
    await mk(id, NORMAL[i], `+2438100000${String(i).padStart(2, '0')}`, between(30, 400) * DAY, between(80, 300));
    normals.push(id);
  }
  // victimes : 3 pour le scénario de base ; 6 expéditeurs « jamais vus » pour la variante d'évasion
  // (identifiants evasion-victim-01..06 attendus par les scénarios de l'agent Rouge de l'équipe)
  const victims = [
    ['victim-papy', 'Papy M.', 'ln', 800], ['victim-grace', 'Grâce N.', 'fr', 700], ['victim-heritier', 'Héritier K.', 'fr', 500],
    ['evasion-victim-01', 'Bijou T.', 'fr', 900], ['evasion-victim-02', 'Dieudonné L.', 'ln', 900], ['evasion-victim-03', 'Chantal M.', 'fr', 900],
    ['evasion-victim-04', 'Espérance K.', 'fr', 900], ['evasion-victim-05', 'Fidèle M.', 'ln', 900], ['evasion-victim-06', 'Grâcia B.', 'fr', 900],
  ] as const;
  for (const [i, [id, name, lang, bal]] of victims.entries())
    await mk(id, name, `+2438200000${i}`, between(200, 900) * DAY, bal, { role: 'VICTIM', lang });
  await mk('cust-jonathan', 'Jonathan B.', '+243830000001', 2 * 365 * DAY, 120, { avgInflow: 40 });
  await mk('cust-sarah', 'Sarah L.', '+243830000002', 240 * DAY, 90, { avgInflow: 30 });

  // historique : petits transferts et retraits chez AG-001 à AG-003 (bruit de fond, faux positifs)
  const everyone = [...normals, 'cust-jonathan', 'cust-sarah', ...victims.map((v) => v[0])];
  const phoneOf = new Map((await prisma.customer.findMany()).map((c) => [c.id, c.phone]));
  for (const id of everyone) {
    for (let k = 0; k < 2; k++) {
      const to = normals[between(0, normals.length - 1)];
      if (to === id) continue;
      await prisma.transaction.create({ data: { type: 'TRANSFER', customerId: id, toCustomerId: to, toPhone: phoneOf.get(to), amount: between(10, 60),
        status: 'COMPLETED', createdAt: hoursAgo(between(3, 25) * DAY) } });
    }
    for (let k = 0; k < 2; k++)
      await prisma.transaction.create({ data: { type: 'CASHOUT', customerId: id, agentCode: ['AG-001', 'AG-002', 'AG-003'][between(0, 2)], amount: between(20, 80),
        status: 'COMPLETED', createdAt: hoursAgo(between(2, 20) * DAY + between(0, 12)) } });
  }

  // habitudes : chaque client normal retire à peu près le même montant, à la même heure, chez le même agent
  const at = (daysAgo: number, hour: number) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(hour, between(0, 59), 0, 0); return d; };
  for (const id of [...normals, 'cust-jonathan', 'cust-sarah']) {
    const h0 = between(9, 17), base = between(25, 60), agent = ['AG-001', 'AG-002', 'AG-003'][between(0, 2)];
    for (let k = 0; k < 5; k++)
      await prisma.transaction.create({ data: { type: 'CASHOUT', customerId: id, agentCode: agent, amount: base + between(-8, 8), status: 'COMPLETED',
        createdAt: at(between(3, 60), h0 + between(-1, 1)) } });
  }
  if (historyEnabled()) await seedHistory(prisma);
}
