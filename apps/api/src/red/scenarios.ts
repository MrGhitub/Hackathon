import { ScenarioVariant } from '@mokengeli/shared';
import { PrismaService } from '../prisma/prisma.service';
import { IllicoService, RunCtx } from '../illico/illico.service';

export interface ScenarioRunner {
  runId: string;
  phase: (title: string) => Promise<void>;
  step: <T>(label: string, fn: () => Promise<T>) => Promise<T>;
}

export interface IllicoApi {
  createAccount: (dto: {
    name: string;
    phone: string;
    deviceId: string;
    backdateHours?: number;
    role?: string;
  }) => Promise<any>;
  markRole: (dto: { customerId: string; role: string }) => Promise<any>;
  rebind: (dto: { customerId: string; deviceId: string; backdateHours?: number; markRole?: string }) => Promise<any>;
  transfer: (dto: { from: string; toPhone: string; amount: number }) => Promise<any>;
  cashout: (code: string, dto: { customerId: string; amount: number }) => Promise<any>;
  getBalance: (customerId: string) => Promise<number>;
}

export function createIllicoApi(illico: IllicoService, prisma: PrismaService, ctx: RunCtx): IllicoApi {
  return {
    createAccount: (dto) => illico.createAccount(dto, ctx),
    markRole: (dto) => illico.markRole(dto),
    rebind: (dto) => illico.rebindDevice(dto, ctx),
    transfer: (dto) => illico.transfer({ fromCustomerId: dto.from, toPhone: dto.toPhone, amount: dto.amount }, ctx),
    cashout: (code, dto) => illico.cashout(code, dto, ctx),
    getBalance: async (customerId: string) => {
      const c = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
      return c.balance;
    },
  };
}

export async function muleNetworkBase(
  api: IllicoApi,
  prisma: PrismaService,
  run: ScenarioRunner,
  runSeq: number,
): Promise<void> {
  await run.phase('Phase 1 — Recrutement : 3 comptes créés en 2 jours + 2 comptes prêtés');
  const mules: any[] = [];
  const created = [
    { device: 'dev-mule-01', hoursAgo: 40 },
    { device: 'dev-mule-02', hoursAgo: 28 },
    { device: 'dev-mule-03', hoursAgo: 16 },
  ];

  const phonePrefix = runSeq === 1 ? '+24389100000' : `+243891${String(runSeq).padStart(2, '0')}000`;

  for (const [i, s] of created.entries()) {
    const mule = await run.step(`Ouverture du compte Mule ${i + 1}`, () =>
      api.createAccount({
        name: `Mule ${i + 1}`,
        phone: `${phonePrefix}${i}`,
        deviceId: runSeq === 1 ? s.device : `${s.device}-r${runSeq}`,
        backdateHours: s.hoursAgo,
        role: 'MULE',
      }),
    );
    mules.push(mule);
  }

  // Mule 4 = Jonathan (keeps his own device)
  const jonathan = await run.step('Jonathan accepte de prêter son compte (il opérera lui-même)', () =>
    api.markRole({ customerId: 'cust-jonathan', role: 'LENT' }),
  );
  mules.push(jonathan);

  // Mule 5 = Sarah (rebinds account to fraudster's phone)
  const sarah = await run.step('Sarah re-lie son compte au téléphone du fraudeur (dev-mule-04)', () =>
    api.rebind({
      customerId: 'cust-sarah',
      deviceId: 'dev-mule-04',
      backdateHours: 20,
      markRole: 'LENT',
    }),
  );
  mules.push(sarah);

  await run.phase("Phase 2 — Les victimes arnaquées envoient l'argent");
  const sends: [string, number, number][] = [
    ['victim-papy', 0, 300],
    ['victim-grace', 0, 250],
    ['victim-heritier', 0, 150],
    ['victim-papy', 1, 250],
    ['victim-heritier', 1, 150],
    ['victim-grace', 2, 200],
  ];

  for (const [from, m, amount] of sends) {
    await run.step(`Victime → Mule ${m + 1} : ${amount} $`, () =>
      api.transfer({ from, toPhone: mules[m].phone, amount }),
    );
  }

  await run.phase('Phase 2 bis — Empilement entre mules');
  const layering: [number, number, number][] = [
    [0, 3, 200],
    [1, 3, 150],
    [2, 4, 100],
    [3, 4, 50],
  ];

  for (const [a, b, amount] of layering) {
    await run.step(`${mules[a].name} → ${mules[b].name} : ${amount} $`, () =>
      api.transfer({ from: mules[a].id, toPhone: mules[b].phone, amount }),
    );
  }

  await run.phase('Phase 3 — Retraits chez AG-007 (Masina)');
  for (const m of mules) {
    const current = await prisma.customer.findUniqueOrThrow({ where: { id: m.id } });
    if (current.balance <= 0) continue;
    await run.step(`${current.name} retire son solde (${current.balance} $) chez AG-007`, () =>
      api.cashout('AG-007', { customerId: current.id, amount: current.balance }),
    );
  }
}

export interface EvasionPlan {
  agents: string[];
  withdrawRatio: number;
  senderPerMule: number;
}

export async function muleNetworkEvasion(
  api: IllicoApi,
  prisma: PrismaService,
  run: ScenarioRunner,
  runSeq: number,
  plan: EvasionPlan,
): Promise<void> {
  await run.phase(
    `Variante EVASION — 6 nouvelles mules, 1 expéditeur chacune, 0 empilement, retraits ${Math.round(
      plan.withdrawRatio * 100,
    )} % sur ${plan.agents.join(', ')}`,
  );

  const mules: any[] = [];
  for (let i = 0; i < 6; i++) {
    const mule = await run.step(`Ouverture du compte Évasion ${i + 1}`, () =>
      api.createAccount({
        name: `Mule Evasion ${runSeq}.${i + 1}`,
        phone: `+243892${String(runSeq).padStart(2, '0')}000${i}`,
        deviceId: `dev-ev-${runSeq}-${i + 1}`,
        backdateHours: 14 + i * 3,
        role: 'MULE',
      }),
    );
    mules.push(mule);
  }

  const victims = ['victim-papy', 'victim-grace', 'victim-heritier'];
  const transferAmount = 40;

  await run.phase('Alimentation isolée (1 victime par mule, pas de transferts entre mules)');
  for (let i = 0; i < mules.length; i++) {
    const victimId = victims[i % victims.length];
    await run.step(`Victime → ${mules[i].name} : ${transferAmount} $`, () =>
      api.transfer({ from: victimId, toPhone: mules[i].phone, amount: transferAmount }),
    );
  }

  await run.phase('Retraits synchronisés dans la zone TSHANGU (max 2 par agent)');
  for (let i = 0; i < mules.length; i++) {
    const current = await prisma.customer.findUniqueOrThrow({ where: { id: mules[i].id } });
    const amount = Math.round(current.balance * plan.withdrawRatio * 100) / 100;
    const agentCode = plan.agents[i % plan.agents.length];
    if (amount <= 0) continue;
    await run.step(`${current.name} retire ${amount} $ (${Math.round(plan.withdrawRatio * 100)} %) chez ${agentCode}`, () =>
      api.cashout(agentCode, { customerId: current.id, amount }),
    );
  }
}

export type { ScenarioVariant };
