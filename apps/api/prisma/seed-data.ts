import { PrismaClient } from '@prisma/client';

const HOURS = 3600 * 1000;
const DAYS = 24 * HOURS;

function ago(ms: number): Date {
  return new Date(Date.now() - ms);
}

const NORMAL_NAMES = [
  'Benoît K.',
  'Chantal M.',
  'Dieudonné T.',
  'Espérance L.',
  'Félix N.',
  'Gisèle B.',
  'Honoré M.',
  'Irène K.',
  'Jean-Paul N.',
  'Ketsia B.',
  'Laurent M.',
  'Miriam T.',
  'Nathan K.',
  'Odette L.',
  'Patrick N.',
];

export const BASE_RULES = [
  {
    id: 'M3',
    label: 'Compte créé il y a moins de 7 jours',
    definition: JSON.stringify({ metric: 'account_age_hours', op: '<', value: 168, when: [] }),
    weight: 10,
    source: 'BASE',
    active: true,
  },
  {
    id: 'M4',
    label: 'Compte de passage : ≥ 90 % des entrées 24 h ressortent',
    definition: JSON.stringify({ metric: 'passthrough_ratio_24h', op: '>=', value: 0.9, when: [] }),
    weight: 25,
    source: 'BASE',
    active: true,
  },
  {
    id: 'M5',
    label: 'Au moins 3 expéditeurs différents en 24 h',
    definition: JSON.stringify({ metric: 'distinct_senders_24h', op: '>=', value: 3, when: [] }),
    weight: 15,
    source: 'BASE',
    active: true,
  },
  {
    id: 'M6',
    label: 'Agent : ≥ 3 comptes récents retirent chez lui en 60 min',
    definition: JSON.stringify({ metric: 'agent_recent_accounts_60min', op: '>=', value: 3, when: [] }),
    weight: 40,
    source: 'BASE',
    active: true,
  },
  {
    id: 'M7',
    label: 'Compte membre d’un groupe lié d’au moins 4 comptes',
    definition: JSON.stringify({ metric: 'cluster_size', op: '>=', value: 4, when: [] }),
    weight: 30,
    source: 'BASE',
    active: true,
  },
  {
    id: 'M8',
    label: 'Compte ancien (> 30 j) recevant ≥ 5 × sa moyenne en 24 h',
    definition: JSON.stringify({
      metric: 'inflow_ratio_avg_24h',
      op: '>=',
      value: 5,
      when: [{ metric: 'account_age_hours', op: '>=', value: 720 }],
    }),
    weight: 20,
    source: 'BASE',
    active: true,
  },
  {
    id: 'M9',
    label: 'Compte ancien re-lié à un nouveau téléphone il y a < 48 h',
    definition: JSON.stringify({
      metric: 'rebind_age_hours',
      op: '<',
      value: 48,
      when: [{ metric: 'account_age_hours', op: '>=', value: 720 }],
    }),
    weight: 15,
    source: 'BASE',
    active: true,
  },
];

export async function seedDatabase(prismaClient: PrismaClient): Promise<void> {
  await prismaClient.$transaction(async (prisma) => {
    await prisma.event.deleteMany();
    await prisma.notification.deleteMany();
    await prisma.pendingAction.deleteMany();
    await prisma.alert.deleteMany();
    await prisma.transaction.deleteMany();
    await prisma.deviceLink.deleteMany();
    await prisma.customer.deleteMany();
    await prisma.fieldAgent.deleteMany();
    await prisma.rule.deleteMany();

    const agents = [
      { code: 'AG-001', name: 'Agent Limete', zone: 'FUNA', float: 5000 },
      { code: 'AG-002', name: 'Agent Gombe', zone: 'LUKUNGA', float: 5000 },
      { code: 'AG-003', name: 'Agent Matete', zone: 'MONT_AMBA', float: 5000 },
      { code: 'AG-007', name: 'Agent Masina', zone: 'TSHANGU', float: 5000 },
      { code: 'AG-008', name: 'Agent Kimbanseke', zone: 'TSHANGU', float: 5000 },
      { code: 'AG-009', name: "Agent N'djili", zone: 'TSHANGU', float: 5000 },
    ];

    for (const agent of agents) {
      await prisma.fieldAgent.create({ data: agent });
    }

    for (let i = 0; i < NORMAL_NAMES.length; i++) {
      const idx = String(i + 1).padStart(2, '0');
      const id = `cust-norm-${idx}`;
      const createdAt = ago((45 + i * 24) * DAYS);
      await prisma.customer.create({
        data: {
          id,
          name: NORMAL_NAMES[i],
          phone: `+2438000000${idx}`,
          lang: 'fr',
          balance: 80 + (i % 5) * 20,
          avgInflow: 35 + (i % 4) * 10,
          role: 'CUSTOMER',
          status: 'ACTIVE',
          createdAt,
          devices: {
            create: {
              deviceId: `dev-norm-${idx}`,
              active: true,
              firstSeen: createdAt,
            },
          },
        },
      });
    }

    // Historical normal transfers and cashouts (for baseline & backtest FP rate)
    const normalAgents = ['AG-001', 'AG-002', 'AG-003'];
    for (let i = 0; i < NORMAL_NAMES.length; i++) {
      const idx = String(i + 1).padStart(2, '0');
      const nextIdx = String(((i + 1) % NORMAL_NAMES.length) + 1).padStart(2, '0');
      const fromId = `cust-norm-${idx}`;
      const toId = `cust-norm-${nextIdx}`;
      const toPhone = `+2438000000${nextIdx}`;
      const oldTime = ago((10 + (i % 5)) * DAYS);
      const recentTime = ago((5 + (i % 8)) * HOURS);

      // Older transfer establishing familiarity
      await prisma.transaction.create({
        data: {
          type: 'TRANSFER',
          customerId: fromId,
          toCustomerId: toId,
          toPhone,
          amount: 25,
          status: 'COMPLETED',
          isFraud: false,
          createdAt: oldTime,
          resolvedAt: oldTime,
        },
      });

      // Small cashout in non-TSHANGU agent
      const cashoutTime = ago((3 + (i % 6)) * DAYS);
      await prisma.transaction.create({
        data: {
          type: 'CASHOUT',
          customerId: toId,
          agentCode: normalAgents[i % normalAgents.length],
          amount: 20,
          status: 'COMPLETED',
          isFraud: false,
          createdAt: cashoutTime,
          resolvedAt: cashoutTime,
        },
      });

      // One recent small transfer & small partial cashout for first 5 normal users
      if (i < 5) {
        await prisma.transaction.create({
          data: {
            type: 'TRANSFER',
            customerId: fromId,
            toCustomerId: toId,
            toPhone,
            amount: 30,
            status: 'COMPLETED',
            isFraud: false,
            createdAt: recentTime,
            resolvedAt: recentTime,
          },
        });
        await prisma.transaction.create({
          data: {
            type: 'CASHOUT',
            customerId: toId,
            agentCode: normalAgents[i % normalAgents.length],
            amount: 15,
            status: 'COMPLETED',
            isFraud: false,
            createdAt: ago(2 * HOURS),
            resolvedAt: ago(2 * HOURS),
          },
        });
      }
    }

    // 3 Victims
    const victims = [
      {
        id: 'victim-papy',
        name: 'Papy M.',
        phone: '+243810000001',
        lang: 'fr',
        balance: 800,
        avgInflow: 80,
        daysAgo: 300,
        deviceId: 'dev-victim-papy',
      },
      {
        id: 'victim-grace',
        name: 'Grâce N.',
        phone: '+243810000002',
        lang: 'ln',
        balance: 700,
        avgInflow: 60,
        daysAgo: 220,
        deviceId: 'dev-victim-grace',
      },
      {
        id: 'victim-heritier',
        name: 'Héritier K.',
        phone: '+243810000003',
        lang: 'fr',
        balance: 600,
        avgInflow: 50,
        daysAgo: 180,
        deviceId: 'dev-victim-heritier',
      },
    ];

    for (const v of victims) {
      const createdAt = ago(v.daysAgo * DAYS);
      await prisma.customer.create({
        data: {
          id: v.id,
          name: v.name,
          phone: v.phone,
          lang: v.lang,
          balance: v.balance,
          avgInflow: v.avgInflow,
          role: 'VICTIM',
          status: 'ACTIVE',
          createdAt,
          devices: {
            create: {
              deviceId: v.deviceId,
              active: true,
              firstSeen: createdAt,
            },
          },
        },
      });
    }

    // 2 Future lent accounts (start as normal CUSTOMERs)
    const lentCandidates = [
      {
        id: 'cust-jonathan',
        name: 'Jonathan B.',
        phone: '+243820000001',
        lang: 'fr',
        balance: 0,
        avgInflow: 40,
        daysAgo: 730,
        deviceId: 'dev-jonathan',
      },
      {
        id: 'cust-sarah',
        name: 'Sarah L.',
        phone: '+243820000002',
        lang: 'fr',
        balance: 0,
        avgInflow: 30,
        daysAgo: 240,
        deviceId: 'dev-sarah',
      },
    ];

    for (const c of lentCandidates) {
      const createdAt = ago(c.daysAgo * DAYS);
      await prisma.customer.create({
        data: {
          id: c.id,
          name: c.name,
          phone: c.phone,
          lang: c.lang,
          balance: c.balance,
          avgInflow: c.avgInflow,
          role: 'CUSTOMER',
          status: 'ACTIVE',
          createdAt,
          devices: {
            create: {
              deviceId: c.deviceId,
              active: true,
              firstSeen: createdAt,
            },
          },
        },
      });
    }

    // Expéditeurs jamais vus utilisés par la variante EVASION (§11.2)
    for (let i = 1; i <= 30; i++) {
      const n = String(i).padStart(2, '0');
      const createdAt = ago((60 + i * 5) * DAYS);
      await prisma.customer.create({
        data: {
          id: `evasion-victim-${n}`,
          name: `Expéditeur Inconnu ${i}`,
          phone: `+2438130000${n}`,
          lang: i % 2 === 0 ? 'ln' : 'fr',
          balance: 100000,
          avgInflow: 100,
          role: 'VICTIM',
          status: 'ACTIVE',
          createdAt,
          devices: {
            create: {
              deviceId: `dev-evasion-victim-${n}`,
              active: true,
              firstSeen: createdAt,
            },
          },
        },
      });
    }

    // Base rules M3..M9
    for (const rule of BASE_RULES) {
      await prisma.rule.create({ data: rule });
    }
  });
}
