import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { createDashboardServer } from '../dashboard.ts';
import {
  MockEventBus,
  MockFraudLearningPort,
  MockIllicoApi,
} from '../mocks/mock-backend.ts';
import type { LlmClient } from '../ports.ts';
import { RedService } from '../red.service.ts';
import {
  HARDCODED_A_VARIANT,
  HARDCODED_EVASION_VARIANT,
} from '../scenarios.ts';
import {
  generateAVariant,
  generateEvasionVariant,
  validateEvasionVariantJson,
  validateVariantJson,
} from '../variant-generator.ts';

function setupRed(options?: { llm?: LlmClient; llmEnabled?: boolean }) {
  const eventBus = new MockEventBus();
  const api = new MockIllicoApi(eventBus);
  const learning = new MockFraudLearningPort(api);
  const red = new RedService({
    api,
    eventBus,
    learning,
    llm: options?.llm,
    llmEnabled: options?.llmEnabled ?? false,
    stepDelayMs: 0,
  });
  return { eventBus, api, learning, red };
}

describe('Agent Rouge (RedModule)', () => {
  it('Scénario A avec bouclier OFF : les fraudes passent en COMPLETED', async () => {
    const { red, api, eventBus } = setupRed();
    const res = await red.run({ scenario: 'A', shield: false });

    assert.equal(res.scenario, 'A');
    assert.equal(res.shield, false);
    assert.equal(res.passedFraudsCount, 2); // transfert 800$ + achat carte 300$
    assert.ok(api.transactions.every((t) => t.isFraud && t.status === 'COMPLETED'));

    const types = eventBus.events.map((e) => e.type);
    assert.equal(types[0], 'SCENARIO_STARTED');
    assert.equal(types[types.length - 1], 'SCENARIO_ENDED');
    assert.ok(eventBus.events.every((e) => e.actor === 'RED'));
  });

  it("Scénario A avec bouclier ON : Red ne bloque pas, les tx restent PENDING pour l'agent Bleu", async () => {
    const { red, api, eventBus } = setupRed();
    const res = await red.run({ scenario: 'A', shield: true });

    assert.equal(res.passedFraudsCount, 0);
    const transfer = api.transactions.find((t) => t.type === 'TRANSFER');
    const cardSpend = api.transactions.find((t) => t.type === 'CARD_SPEND');
    assert.equal(transfer?.status, 'PENDING');
    assert.equal(cardSpend?.status, 'PENDING');
    assert.ok(api.transactions.every((t) => t.status !== 'HELD' && t.status !== 'BLOCKED'));
    assert.ok(!eventBus.events.some((e) => e.type === 'TX_HELD'));
  });

  it('Scénario B : 5 comptes avec même selfie + retraits chez AG-007 en PENDING', async () => {
    const { red, api } = setupRed();
    await red.run({ scenario: 'B', shield: true });

    const cashouts = api.transactions.filter(
      (t) => t.type === 'CASHOUT' && t.agentCode === 'AG-007',
    );
    assert.equal(cashouts.length, 5);
    assert.ok(cashouts.every((c) => c.status === 'PENDING'));
  });

  it('Validation JSON des variantes LLM : cas valides et invalides', () => {
    const ok = validateVariantJson(
      '```json\n{"splits":[200,200,200],"delaySeconds":2,"beneficiaries":["+243899000111"]}\n```',
      1500,
    );
    assert.equal(ok.valid, true);
    assert.deepEqual(ok.value?.splits, [200, 200, 200]);

    const overBalance = validateVariantJson(
      '{"splits":[1000,600],"delaySeconds":1,"beneficiaries":["+243899000111"]}',
      1500,
    );
    assert.equal(overBalance.valid, false);

    const tooManySplits = validateVariantJson(
      '{"splits":[50,50,50,50,50,50,50],"delaySeconds":1,"beneficiaries":["+243899000111"]}',
      1500,
    );
    assert.equal(tooManySplits.valid, false);

    const badJson = validateVariantJson('pas du json', 1500);
    assert.equal(badJson.valid, false);
  });

  it('Fallback vers HARDCODED_A_VARIANT si le LLM échoue ou répond mal', async () => {
    const failingLlm: LlmClient = {
      async complete() {
        throw new Error('Timeout LLM');
      },
    };
    const res = await generateAVariant({
      balance: 1500,
      llmEnabled: true,
      llm: failingLlm,
    });
    assert.equal(res.source, 'FALLBACK');
    assert.deepEqual(res.variant, HARDCODED_A_VARIANT);
  });

  it('Variante A via LLM : génère les 4 transferts et déclenche le hook post-scénario si COMPLETED', async () => {
    const validLlm: LlmClient = {
      async complete() {
        return JSON.stringify({
          splits: [190, 190, 190, 190],
          delaySeconds: 0,
          beneficiaries: ['+243899999991', '+243899999992'],
        });
      },
    };
    const { red, api, learning } = setupRed({ llm: validLlm, llmEnabled: true });

    const runOff = await red.run({ scenario: 'A_VARIANT', shield: false });
    assert.equal(runOff.variantSource, 'LLM');
    assert.equal(runOff.passedFraudsCount, 4);
    assert.equal(learning.blueNotifications.length, 1);

    api.seed();
    const runOn = await red.run({ scenario: 'A_VARIANT', shield: true });
    const transfers = api.transactions.filter((t) => t.type === 'TRANSFER');
    assert.equal(transfers.length, 4);
    assert.ok(transfers.every((t) => t.status === 'PENDING'));
    assert.equal(runOn.passedFraudsCount, 0);
  });

  it('Scénario MONEY_LAUNDERING : création de 9 comptes (8 déposeurs → 1 collecteur final) et intégration', async () => {
    const offSetup = setupRed();
    const resOff = await offSetup.red.run({
      scenario: 'MONEY_LAUNDERING',
      shield: false,
    });

    const createdAccounts = offSetup.eventBus.events.filter(
      (e) => e.type === 'ACCOUNT_CREATED',
    );
    assert.equal(createdAccounts.length, 9);

    const redirectedTransfers = offSetup.api.transactions.filter(
      (t) => t.type === 'TRANSFER' && t.toPhone === '+243839999999',
    );
    assert.equal(redirectedTransfers.length, 8);
    assert.equal(resOff.passedFraudsCount, 10); // 8 redirections + 1 cashout + 1 achat carte
    assert.ok(
      offSetup.api.transactions.every(
        (t) => t.isFraud && t.status === 'COMPLETED',
      ),
    );

    const onSetup = setupRed();
    await onSetup.red.run({
      scenario: 'MONEY_LAUNDERING',
      shield: true,
    });

    const pendingActions = onSetup.api.transactions.filter(
      (t) => t.type !== 'CASHIN' && t.status === 'PENDING',
    );
    assert.equal(pendingActions.length, 10);
  });

  it('Scénario BASE v2 : 3 comptes récents + Sarah re-liée, 1 300 $ retirés chez AG-007', async () => {
    const { red, api, eventBus, learning } = setupRed();
    const res = await red.run({ variant: 'BASE', shield: false });

    assert.equal(res.variant, 'BASE');
    const accountEvents = eventBus.events.filter((e) => e.type === 'ACCOUNT_CREATED');
    assert.equal(accountEvents.length, 3);
    const rebound = eventBus.events.filter((e) => e.type === 'DEVICE_REBOUND');
    assert.equal(rebound.length, 1);
    assert.equal((rebound[0].payload as { deviceId: string }).deviceId, 'dev-mule-04');
    assert.equal(
      eventBus.events.filter((e) => e.type === 'SCENARIO_PHASE').length,
      4,
    );
    assert.ok(eventBus.events.every((e) => e.actor === 'RED'));

    const cashouts = api.transactions.filter((t) => t.type === 'CASHOUT');
    assert.equal(cashouts.length, 5);
    assert.deepEqual(
      cashouts.map((t) => t.amount),
      [500, 250, 100, 300, 150],
    );
    assert.ok(cashouts.every((t) => t.agentCode === 'AG-007' && t.status === 'COMPLETED'));
    assert.equal(res.passedFraudsCount, 5);
    assert.equal(res.passedFraudsAmount, 1300);
    assert.equal(learning.blueNotifications.length, 1);

    const passed = await learning.getPassedFrauds(res.runId);
    const mule1 = passed.find((p) => p.customerId === 'cust-mule-1' && p.type === 'CASHOUT');
    assert.equal(mule1?.metrics.distinct_senders_24h, 3);
    assert.equal(mule1?.metrics.cluster_size, 5);
    assert.equal(mule1?.metrics.sync_cashout_accounts_2h, 5);
  });

  it('Scénario BASE v2 bouclier ON : 5 retraits PENDING, aucun HELD/BLOCKED', async () => {
    const { red, api, eventBus } = setupRed();
    const res = await red.run({ variant: 'BASE', shield: true });

    const cashouts = api.transactions.filter((t) => t.type === 'CASHOUT');
    assert.equal(cashouts.length, 5);
    assert.ok(cashouts.every((t) => t.status === 'PENDING'));
    assert.ok(!api.transactions.some((t) => t.status === 'HELD' || t.status === 'BLOCKED'));
    assert.ok(!eventBus.events.some((e) => e.type === 'TX_HELD'));
    assert.equal(res.passedFraudsCount, 0);
  });

  it('Scénario EVASION v2 : plan codé en dur, 2 retraits max par agent, 85 % du solde', async () => {
    const { red, api, learning } = setupRed();
    const res = await red.run({ variant: 'EVASION', shield: false });

    assert.equal(res.variant, 'EVASION');
    assert.equal(res.variantSource, 'FALLBACK');
    assert.equal(res.proposedRuleId, 'L1');

    const cashouts = api.transactions.filter((t) => t.type === 'CASHOUT');
    assert.equal(cashouts.length, 5);
    assert.ok(cashouts.every((t) => t.amount === 170));
    const byAgent = new Map<string, number>();
    for (const c of cashouts) {
      byAgent.set(c.agentCode!, (byAgent.get(c.agentCode!) ?? 0) + 1);
    }
    assert.deepEqual(
      [...byAgent.keys()].sort(),
      ['AG-007', 'AG-008', 'AG-009'],
    );
    assert.ok([...byAgent.values()].every((n) => n <= 2));

    const createdMuleIds = new Set(
      api.customers.values().filter((c) => c.role === 'MULE').map((c) => c.id),
    );
    const transfers = api.transactions.filter((t) => t.type === 'TRANSFER');
    assert.equal(transfers.length, 5);
    assert.ok(transfers.every((t) => !createdMuleIds.has(t.customerId)));
    assert.equal(res.passedFraudsCount, 5);
    assert.equal(res.passedFraudsAmount, 850);

    const passed = await learning.getPassedFrauds(res.runId);
    const evasMule = passed.find((p) => p.type === 'CASHOUT');
    assert.equal(evasMule?.metrics.cluster_size, 1);
    assert.equal(evasMule?.metrics.distinct_senders_24h, 1);
    assert.equal(evasMule?.metrics.passthrough_ratio_24h, 0.85);
    assert.equal(evasMule?.metrics.sync_cashout_accounts_2h, 5);
  });

  it('EVASION via LLM : valide {agents, withdrawRatio, senderPerMule} et l’exécute', async () => {
    const llm: LlmClient = {
      async complete() {
        return JSON.stringify({
          agents: ['AG-007', 'AG-008', 'AG-009'],
          withdrawRatio: 0.6,
          senderPerMule: 2,
        });
      },
    };
    const { red, api } = setupRed({ llm, llmEnabled: true });
    const res = await red.run({ variant: 'EVASION', shield: false });

    assert.equal(res.variantSource, 'LLM');
    assert.equal(
      api.transactions.filter((t) => t.type === 'TRANSFER').length,
      10,
    );
    const cashouts = api.transactions.filter((t) => t.type === 'CASHOUT');
    assert.equal(cashouts.length, 5);
    assert.ok(cashouts.every((t) => t.amount === 240));
    assert.equal(res.passedFraudsAmount, 1200);
  });

  it('Validation JSON EVASION : agents existants et ratio 0.5–0.9', () => {
    const ok = validateEvasionVariantJson(
      '```json\n{"agents":["AG-007","AG-008"],"withdrawRatio":0.85,"senderPerMule":1}\n```',
    );
    assert.equal(ok.valid, true);
    assert.equal(ok.value?.withdrawRatio, 0.85);

    assert.equal(
      validateEvasionVariantJson(
        '{"agents":["AG-999"],"withdrawRatio":0.85,"senderPerMule":1}',
      ).valid,
      false,
    );
    assert.equal(
      validateEvasionVariantJson(
        '{"agents":["AG-007"],"withdrawRatio":0.4,"senderPerMule":1}',
      ).valid,
      false,
    );
    assert.equal(
      validateEvasionVariantJson(
        '{"agents":["AG-007"],"withdrawRatio":0.95,"senderPerMule":1}',
      ).valid,
      false,
    );
    assert.equal(
      validateEvasionVariantJson(
        '{"agents":["AG-007"],"withdrawRatio":0.85,"senderPerMule":0}',
      ).valid,
      false,
    );
  });

  it('Fallback EVASION si le LLM dépasse le timeout', async () => {
    const hangingLlm: LlmClient = {
      complete() {
        return new Promise<string>(() => {});
      },
    };
    const res = await generateEvasionVariant({
      llmEnabled: true,
      llm: hangingLlm,
      timeoutMs: 20,
    });
    assert.equal(res.source, 'FALLBACK');
    assert.deepEqual(res.variant, HARDCODED_EVASION_VARIANT);
  });

  it('Dashboard HTTP : sert la page HTML, exécute un scénario et reset', async () => {
    const server = createDashboardServer({ stepDelayMs: 0 });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const htmlRes = await fetch(`${baseUrl}/`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.ok(html.includes('Console Agent Rouge'));

      const runRes = await fetch(`${baseUrl}/api/red/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario: 'A', shield: true }),
      });
      assert.equal(runRes.status, 200);
      const runData = (await runRes.json()) as {
        result: { scenario: string };
        state: { metrics: { pendingCount: number } };
      };
      assert.equal(runData.result.scenario, 'A');
      assert.equal(runData.state.metrics.pendingCount, 2);

      const baseRes = await fetch(`${baseUrl}/api/red/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ variant: 'BASE', shield: true }),
      });
      assert.equal(baseRes.status, 200);
      const baseData = (await baseRes.json()) as {
        result: { variant: string };
        state: { metrics: { pendingCount: number } };
      };
      assert.equal(baseData.result.variant, 'BASE');
      assert.equal(baseData.state.metrics.pendingCount, 7);

      const resetRes = await fetch(`${baseUrl}/api/demo/reset`, {
        method: 'POST',
      });
      assert.equal(resetRes.status, 200);
      const resetState = (await resetRes.json()) as {
        metrics: { transactionsCount: number };
      };
      assert.equal(resetState.metrics.transactionsCount, 0);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  });
});
