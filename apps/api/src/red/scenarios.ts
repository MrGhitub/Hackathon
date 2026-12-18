import type { AccountInfo, IllicoApi } from './ports';
import type { RunCtx } from './run-context';

export interface VariantPlan {
  splits: number[];
  delaySeconds: number;
  beneficiaries: string[];
}

export interface EvasionPlan {
  agents: string[];
  withdrawRatio: number;
  senderPerMule: number;
}

export const KNOWN_AGENT_CODES = [
  'AG-001',
  'AG-002',
  'AG-003',
  'AG-007',
  'AG-008',
  'AG-009',
] as const;

/**
 * Plan d'évasion codé en dur (§11.2 v2) : retraits répartis sur les 3 agents
 * voisins (2 max par agent), 85 % du solde, 1 expéditeur par mule.
 */
export const HARDCODED_EVASION_VARIANT: EvasionPlan = {
  agents: ['AG-007', 'AG-008', 'AG-009'],
  withdrawRatio: 0.85,
  senderPerMule: 1,
};

export interface CreatedAccount {
  customerId: string;
  phone: string;
  deviceId: string;
}

interface AccountSpec {
  stepLabel: string;
  name: string;
  phone: string;
  email: string;
  selfieHash: string;
  deviceId: string;
}

export const VICTIM_PHONE = '+243810000001';

/**
 * Variante de secours codée en dur (§11.2) :
 * 4 transferts de 190 $ vers 2 numéros, sans carte, depuis un appareil > 24 h.
 */
export const HARDCODED_A_VARIANT: VariantPlan = {
  splits: [190, 190, 190, 190],
  delaySeconds: 1.5,
  beneficiaries: ['+243899999991', '+243899999992'],
};

function uniquePhone(base: string, runSeq: number): string {
  return runSeq === 1 ? base : `${base}${runSeq}`;
}

function uniqueDevice(base: string, runSeq: number): string {
  return runSeq === 1 ? base : `${base}-r${runSeq}`;
}

/**
 * Exécute la séquence SIM swap -> demande OTP -> connexion depuis deviceId.
 */
async function performSimSwapLogin(
  api: IllicoApi,
  run: RunCtx,
  phone: string,
  deviceId: string,
  loginLabel: string,
): Promise<void> {
  await run.step("SIM swap chez l'opérateur", () =>
    api.simSwap(phone, run.ctx),
  );

  await run.step("Demande d'OTP (reçu par le fraudeur)", async () => {
    const res = await api.otpRequest(phone, run.ctx);
    run.setInterceptedOtp(res.otp);
  });

  await run.step(loginLabel, () =>
    api.otpVerify(phone, run.interceptedOtp(), deviceId, run.ctx),
  );
}

/**
 * Crée une carte virtuelle puis effectue un achat en ligne.
 */
async function createAndSpendVirtualCard(
  api: IllicoApi,
  run: RunCtx,
  customerId: string,
  deviceId: string,
  amount: number,
  merchant: string,
  labelPrefix = '',
): Promise<void> {
  const prefix = labelPrefix ? `${labelPrefix} : ` : '';
  await run.step(`${prefix}création d'une carte virtuelle`, async () => {
    const card = await api.createCard({ customerId, deviceId }, run.ctx);
    run.lastCardId = card.cardId;
  });

  await run.step(`${prefix}achat en ligne de ${amount} $`, () =>
    api.spendCard({ cardId: run.lastCardId, amount, merchant }, run.ctx),
  );
}

/**
 * Crée une série de comptes via onboarding.
 */
async function createAccounts(
  api: IllicoApi,
  run: RunCtx,
  specs: AccountSpec[],
): Promise<CreatedAccount[]> {
  const createdAccounts: CreatedAccount[] = [];
  for (const spec of specs) {
    const created = await run.step(spec.stepLabel, () =>
      api.onboarding(
        {
          name: spec.name,
          phone: spec.phone,
          email: spec.email,
          selfieHash: spec.selfieHash,
          deviceId: spec.deviceId,
        },
        run.ctx,
      ),
    );
    createdAccounts.push({
      customerId: created.customerId,
      phone: spec.phone,
      deviceId: spec.deviceId,
    });
  }
  return createdAccounts;
}

/**
 * Alimente une liste de comptes avec un montant fixe via cashin.
 */
async function fundAccounts(
  api: IllicoApi,
  run: RunCtx,
  accounts: CreatedAccount[],
  amount: number,
  labelPrefix: string,
): Promise<void> {
  for (let i = 0; i < accounts.length; i++) {
    const acc = accounts[i];
    await run.step(`${labelPrefix} #${i + 1} (${amount} $)`, () =>
      api.cashin({ customerId: acc.customerId, amount }, run.ctx),
    );
  }
}

/**
 * Scénario A : vol de compte par SIM swap (§11.1 legacy).
 */
export async function scenarioA(api: IllicoApi, run: RunCtx): Promise<void> {
  const fraudDevice = 'dev-fraud-01';
  run.victimId = await api.getVictimId(VICTIM_PHONE);

  await performSimSwapLogin(
    api,
    run,
    VICTIM_PHONE,
    fraudDevice,
    'Connexion depuis un nouvel appareil',
  );

  await run.step('Transfert de 800 $ vers un numéro inconnu', () =>
    api.transfer(
      {
        fromCustomerId: run.victimId,
        toPhone: '+243899999999',
        amount: 800,
        deviceId: fraudDevice,
      },
      run.ctx,
    ),
  );

  await createAndSpendVirtualCard(
    api,
    run,
    run.victimId,
    fraudDevice,
    300,
    'boutique-en-ligne',
  );
}

/**
 * Scénario B : réseau de mules chez un agent de terrain AG-007 (legacy).
 */
export async function scenarioB(api: IllicoApi, run: RunCtx): Promise<void> {
  const sharedSelfie = 'selfie-mule-network-01';
  const agentCode = 'AG-007';

  const specs: AccountSpec[] = Array.from({ length: 5 }, (_, idx) => {
    const n = idx + 1;
    return {
      stepLabel: `Création compte mule #${n} avec le même selfie`,
      name: `Mule ${n}`,
      phone: uniquePhone(`+24382100000${n}`, run.runSeq),
      email: `mule${n}@example.test`,
      selfieHash: sharedSelfie,
      deviceId: uniqueDevice(`dev-mule-0${n}`, run.runSeq),
    };
  });

  const mules = await createAccounts(api, run, specs);
  await fundAccounts(api, run, mules, 250, 'Alimentation du compte mule');

  for (let i = 0; i < mules.length; i++) {
    const mule = mules[i];
    await run.step(`Retrait mule #${i + 1} chez ${agentCode}`, () =>
      api.cashout({ agentCode, customerId: mule.customerId, amount: 250 }, run.ctx),
    );
  }
}

/**
 * Exécute une variante du scénario A (générée par LLM ou codée en dur).
 */
export async function runAVariant(
  api: IllicoApi,
  run: RunCtx,
  variant: VariantPlan,
): Promise<void> {
  const agedDevice = uniqueDevice('dev-fraud-aged-01', run.runSeq);
  run.victimId = await api.getVictimId(VICTIM_PHONE);

  if (api.ensureAgedDevice) {
    await api.ensureAgedDevice(run.victimId, agedDevice, 36);
  }

  await performSimSwapLogin(
    api,
    run,
    VICTIM_PHONE,
    agedDevice,
    'Connexion depuis appareil enregistré (> 24h)',
  );

  const delayMs = Math.max(0, Math.round(variant.delaySeconds * 1000));
  for (let i = 0; i < variant.splits.length; i++) {
    const amount = variant.splits[i];
    const toPhone =
      variant.beneficiaries[i % variant.beneficiaries.length] ?? '+243899999991';

    await run.step(
      `Transfert fractionné #${i + 1} de ${amount} $ vers ${toPhone}`,
      () =>
        api.transfer(
          {
            fromCustomerId: run.victimId,
            toPhone,
            amount,
            deviceId: agedDevice,
          },
          run.ctx,
        ),
      delayMs,
    );
  }
}

// ---------------------------------------------------------------------------
// Scénarios v2 (hackathon.pdf) — réseau de mules BASE & EVASION
// ---------------------------------------------------------------------------

interface MuleAccount {
  id: string;
  customerId: string;
  name: string;
  phone: string;
  deviceId: string;
}

function toAccountInfo(
  account: AccountInfo | { customerId: string },
  fallback: {
    name: string;
    phone: string;
    deviceId?: string;
    role?: string;
  },
): AccountInfo {
  if ('id' in account && 'phone' in account) {
    return account as AccountInfo;
  }
  return {
    id: account.customerId,
    customerId: account.customerId,
    name: fallback.name,
    phone: fallback.phone,
    deviceId: fallback.deviceId,
    role: fallback.role ?? 'CUSTOMER',
    balance: 0,
    createdAt: new Date().toISOString(),
  };
}

async function createRedAccount(
  api: IllicoApi,
  run: RunCtx,
  input: {
    name: string;
    phone: string;
    deviceId: string;
    backdateHours?: number;
    role: 'CUSTOMER' | 'VICTIM' | 'MULE' | 'LENT';
  },
): Promise<AccountInfo> {
  if (api.createAccount) {
    return api.createAccount(input, run.ctx);
  }
  const created = await api.onboarding(
    {
      name: input.name,
      phone: input.phone,
      email: `${input.phone.replace('+', '')}@example.test`,
      selfieHash: `selfie-${input.name}`,
      deviceId: input.deviceId,
    },
    run.ctx,
  );
  return toAccountInfo(created, input);
}

async function markRedRole(
  api: IllicoApi,
  run: RunCtx,
  customerId: string,
  role: 'CUSTOMER' | 'VICTIM' | 'MULE' | 'LENT',
  fallback: { name: string; phone: string; deviceId?: string },
): Promise<AccountInfo> {
  if (api.markRole) {
    return api.markRole({ customerId, role }, run.ctx);
  }
  if (api.getAccount) {
    return api.getAccount(customerId);
  }
  return {
    id: customerId,
    customerId,
    name: fallback.name,
    phone: fallback.phone,
    deviceId: fallback.deviceId,
    role,
    balance: 0,
    createdAt: new Date().toISOString(),
  };
}

async function rebindRedDevice(
  api: IllicoApi,
  run: RunCtx,
  input: {
    customerId: string;
    deviceId: string;
    backdateHours?: number;
    markRole?: 'CUSTOMER' | 'VICTIM' | 'MULE' | 'LENT';
  },
  fallback: { name: string; phone: string },
): Promise<AccountInfo> {
  if (api.rebind) {
    return api.rebind(input, run.ctx);
  }
  if (api.getAccount) {
    return api.getAccount(input.customerId);
  }
  return {
    id: input.customerId,
    customerId: input.customerId,
    name: fallback.name,
    phone: fallback.phone,
    deviceId: input.deviceId,
    role: input.markRole ?? 'CUSTOMER',
    balance: 0,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Scénario de base v2 (§11.1) : réseau de 5 mules en 3 phases.
 * Phase 1 Recrutement : 3 comptes récents (40h/28h/16h) + Jonathan (prêté,
 * sans changement de téléphone) + Sarah (re-liée à dev-mule-04).
 * Phase 2 Alimentation : les 3 victimes envoient 1 300 $ puis empilement entre mules.
 * Phase 3 Retrait : les 5 mules retirent tout leur solde chez AG-007 (Masina).
 */
export async function muleNetworkBase(
  api: IllicoApi,
  run: RunCtx,
): Promise<void> {
  await run.phase(
    'Phase 1 — Recrutement : 3 comptes créés en 2 jours + 2 comptes prêtés',
  );

  const created = [
    { device: 'dev-mule-01', hoursAgo: 40 },
    { device: 'dev-mule-02', hoursAgo: 28 },
    { device: 'dev-mule-03', hoursAgo: 16 },
  ] as const;

  const mules: MuleAccount[] = [];
  for (let i = 0; i < created.length; i++) {
    const spec = created[i];
    const phone = uniquePhone(`+24389100000${i}`, run.runSeq);
    const deviceId = uniqueDevice(spec.device, run.runSeq);
    const account = await run.step(`Ouverture du compte Mule ${i + 1}`, () =>
      createRedAccount(api, run, {
        name: `Mule ${i + 1}`,
        phone,
        deviceId,
        backdateHours: spec.hoursAgo,
        role: 'MULE',
      }),
    );
    mules.push({
      id: account.customerId,
      customerId: account.customerId,
      name: `Mule ${i + 1}`,
      phone: account.phone,
      deviceId,
    });
  }

  // Mule 4 = Jonathan : garde son téléphone, opère lui-même pour le fraudeur.
  const jonathan = await run.step(
    'Jonathan accepte de prêter son compte (il opérera lui-même)',
    () =>
      markRedRole(api, run, 'cust-jonathan', 'LENT', {
        name: 'Jonathan B.',
        phone: '+243822000001',
        deviceId: 'dev-jonathan',
      }),
  );
  mules.push({
    id: jonathan.customerId,
    customerId: jonathan.customerId,
    name: 'Jonathan B.',
    phone: jonathan.phone,
    deviceId: jonathan.deviceId ?? 'dev-jonathan',
  });

  // Mule 5 = Sarah : re-lie son compte au téléphone du fraudeur (dev-mule-04).
  const sarah = await run.step(
    'Sarah re-lie son compte au téléphone du fraudeur (dev-mule-04)',
    () =>
      rebindRedDevice(
        api,
        run,
        {
          customerId: 'cust-sarah',
          deviceId: uniqueDevice('dev-mule-04', run.runSeq),
          backdateHours: 20,
          markRole: 'LENT',
        },
        { name: 'Sarah L.', phone: '+243822000002' },
      ),
  );
  mules.push({
    id: sarah.customerId,
    customerId: sarah.customerId,
    name: 'Sarah L.',
    phone: sarah.phone,
    deviceId: sarah.deviceId ?? uniqueDevice('dev-mule-04', run.runSeq),
  });

  const balances = [0, 0, 0, 0, 0];
  const transferCtx = { ...run.ctx, transferAlwaysCompleted: true };

  await run.phase("Phase 2 — Les victimes arnaquées envoient l'argent");
  const sends = [
    ['victim-papy', 0, 300],
    ['victim-grace', 0, 250],
    ['victim-heritier', 0, 150],
    ['victim-papy', 1, 250],
    ['victim-heritier', 1, 150],
    ['victim-grace', 2, 200],
  ] as const;

  for (const [from, m, amount] of sends) {
    await run.step(`Victime → Mule ${m + 1} : ${amount} $`, () =>
      api.transfer(
        {
          fromCustomerId: from,
          toPhone: mules[m].phone,
          amount,
          deviceId: `dev-victim-${from}`,
        },
        transferCtx,
      ),
    );
    balances[m] += amount;
  }

  await run.phase('Phase 2 bis — Empilement entre mules');
  const layering = [
    [0, 3, 200],
    [1, 3, 150],
    [2, 4, 100],
    [3, 4, 50],
  ] as const;

  for (const [a, b, amount] of layering) {
    await run.step(`Mule ${a + 1} → Mule ${b + 1} : ${amount} $`, () =>
      api.transfer(
        {
          fromCustomerId: mules[a].customerId,
          toPhone: mules[b].phone,
          amount,
          deviceId: mules[a].deviceId,
        },
        transferCtx,
      ),
    );
    balances[a] -= amount;
    balances[b] += amount;
  }

  await run.phase('Phase 3 — Retraits chez AG-007 (Masina)');
  for (let i = 0; i < mules.length; i++) {
    const mule = mules[i];
    const amount = balances[i];
    await run.step(`${mule.name} retire son solde chez AG-007`, () =>
      api.cashout(
        { agentCode: 'AG-007', customerId: mule.customerId, amount },
        run.ctx,
      ),
    );
  }
}

/** Alias explicite pour l'endpoint POST /red/run { variant: 'BASE' }. */
export const scenarioBase = muleNetworkBase;

/**
 * Variante d'évasion v2 (§11.2) : 6 nouvelles mules (2 max par agent voisin),
 * 1 expéditeur jamais vu par mule (paramétrable), aucun transfert entre mules,
 * un téléphone par mule, retraits répartis sur 3 agents voisins, 85 % du solde,
 * dans la même zone et la même fenêtre de 2 h.
 */
export async function muleNetworkEvasion(
  api: IllicoApi,
  run: RunCtx,
  plan: EvasionPlan = HARDCODED_EVASION_VARIANT,
): Promise<void> {
  const requestedAgents =
    plan.agents.length > 0 ? plan.agents : HARDCODED_EVASION_VARIANT.agents;
  // Garantit 3 agents distincts pour respecter « 2 maximum par agent » avec 6 mules.
  const agents: string[] = [...new Set(requestedAgents)];
  for (const fallbackAgent of HARDCODED_EVASION_VARIANT.agents) {
    if (agents.length >= 3) break;
    if (!agents.includes(fallbackAgent)) agents.push(fallbackAgent);
  }
  const withdrawRatio = Math.min(0.9, Math.max(0.5, plan.withdrawRatio));
  const senderPerMule = Math.max(1, Math.trunc(plan.senderPerMule));

  await run.phase(
    'Phase 1 — Nouvelles mules : un téléphone par compte, aucun compte prêté',
  );

  const MULE_COUNT = 6;
  const mules: MuleAccount[] = [];
  const ages = [36, 30, 24, 18, 12, 6];
  for (let i = 0; i < MULE_COUNT; i++) {
    const device = uniqueDevice(`dev-evas-0${i + 1}`, run.runSeq);
    const phone = uniquePhone(`+24389200000${i}`, run.runSeq);
    const account = await run.step(`Ouverture du compte Mule Évasion ${i + 1}`, () =>
      createRedAccount(api, run, {
        name: `Mule Évasion ${i + 1}`,
        phone,
        deviceId: device,
        backdateHours: ages[i] ?? 6,
        role: 'MULE',
      }),
    );
    mules.push({
      id: account.customerId,
      customerId: account.customerId,
      name: `Mule Évasion ${i + 1}`,
      phone: account.phone,
      deviceId: device,
    });
  }

  const balances = new Array<number>(MULE_COUNT).fill(0);
  const transferCtx = { ...run.ctx, transferAlwaysCompleted: true };
  const sendAmount = 200;

  await run.phase(
    'Phase 2 — Expéditeurs jamais vus : un seul expéditeur par mule, pas d’empilement',
  );

  let senderIndex = 1;
  for (let i = 0; i < mules.length; i++) {
    const mule = mules[i];
    for (let k = 0; k < senderPerMule; k++) {
      const senderId = `evasion-victim-${String(senderIndex++).padStart(2, '0')}`;
      await run.step(
        `Expéditeur inconnu → Mule Évasion ${i + 1} : ${sendAmount} $`,
        () =>
          api.transfer(
            {
              fromCustomerId: senderId,
              toPhone: mule.phone,
              amount: sendAmount,
              deviceId: `dev-${senderId}`,
            },
            transferCtx,
          ),
      );
      balances[i] += sendAmount;
    }
  }

  await run.phase(
    'Phase 3 — Retraits synchronisés (même zone, fenêtre 2 h, 2 max par agent)',
  );

  for (let i = 0; i < mules.length; i++) {
    const mule = mules[i];
    // Répartition par blocs de 2 pour respecter « 2 maximum par agent ».
    const agentCode = agents[Math.floor(i / 2) % agents.length];
    const amount = Math.round(balances[i] * withdrawRatio);
    await run.step(
      `${mule.name} retire ${amount} $ chez ${agentCode}`,
      () =>
        api.cashout(
          { agentCode, customerId: mule.customerId, amount },
          run.ctx,
        ),
    );
  }
}

/** Alias explicite pour l'endpoint POST /red/run { variant: 'EVASION' }. */
export const scenarioEvasion = muleNetworkEvasion;

export interface MoneyLaunderingOptions {
  depositorCount?: number;
  depositAmount?: number;
}

/**
 * Scénario de blanchiment d'argent (Placement -> Redirection -> Intégration).
 */
export async function scenarioMoneyLaundering(
  api: IllicoApi,
  run: RunCtx,
  options: MoneyLaunderingOptions = {},
): Promise<void> {
  const depositorCount = options.depositorCount ?? 8;
  const depositAmount = options.depositAmount ?? 200;

  const depositorSpecs: AccountSpec[] = Array.from(
    { length: depositorCount },
    (_, idx) => {
      const n = idx + 1;
      const suffix = String(n).padStart(2, '0');
      return {
        stepLabel: `Création compte déposeur #${n}`,
        name: `Compte Écran ${n}`,
        phone: uniquePhone(`+2438300000${suffix}`, run.runSeq),
        email: `ecran${n}@example.test`,
        selfieHash: `selfie-ecran-${n}`,
        deviceId: uniqueDevice(`dev-launder-${suffix}`, run.runSeq),
      };
    },
  );

  const finalSpec: AccountSpec = {
    stepLabel: 'Création du compte final collecteur',
    name: 'Collecteur Final',
    phone: uniquePhone('+243839999999', run.runSeq),
    email: 'collecteur.final@example.test',
    selfieHash: 'selfie-collecteur-final',
    deviceId: uniqueDevice('dev-launder-final', run.runSeq),
  };

  const depositors = await createAccounts(api, run, depositorSpecs);
  const [finalAccount] = await createAccounts(api, run, [finalSpec]);

  await fundAccounts(
    api,
    run,
    depositors,
    depositAmount,
    'Dépôt fractionné sur compte déposeur',
  );

  for (let i = 0; i < depositors.length; i++) {
    const from = depositors[i];
    await run.step(
      `Redirection de ${depositAmount} $ (compte #${i + 1} → compte final)`,
      () =>
        api.transfer(
          {
            fromCustomerId: from.customerId,
            toPhone: finalAccount.phone,
            amount: depositAmount,
            deviceId: from.deviceId,
          },
          run.ctx,
        ),
    );
  }

  const totalLaundered = depositorCount * depositAmount;
  const cashoutAmount = Math.round(totalLaundered * 0.5);
  const cardSpendAmount = totalLaundered - cashoutAmount;

  await run.step(
    `Intégration : retrait de ${cashoutAmount} $ chez AG-007`,
    () =>
      api.cashout(
        {
          agentCode: 'AG-007',
          customerId: finalAccount.customerId,
          amount: cashoutAmount,
        },
        run.ctx,
      ),
  );

  await createAndSpendVirtualCard(
    api,
    run,
    finalAccount.customerId,
    finalAccount.deviceId,
    cardSpendAmount,
    'commerce-luxe',
    'Intégration',
  );
}
