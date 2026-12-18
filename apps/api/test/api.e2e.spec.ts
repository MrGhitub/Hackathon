import 'dotenv/config';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { NestFactory } from '@nestjs/core';
import { INestApplication } from '@nestjs/common';
import { AppModule } from '../src/app.module';

let app: INestApplication;
let baseUrl: string;

async function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${method} ${path}: ${text}`);
  }
  return text ? (JSON.parse(text) as T) : ({} as T);
}

describe('MOKENGELI Backend E2E', () => {
  before(async () => {
    process.env.LLM_ENABLED = 'false';
    app = await NestFactory.create(AppModule, { logger: ['error', 'warn'] });
    await app.listen(0);
    const addr = app.getHttpServer().address();
    const port = typeof addr === 'object' && addr ? addr.port : 3001;
    baseUrl = `http://127.0.0.1:${port}`;
    await api('/demo/reset', 'POST');
  });

  after(async () => {
    await app.close();
  });

  it('1. Base scenario with shield OFF lets all 5 cashouts (1300 $) pass and builds graph', async () => {
    await api('/demo/reset', 'POST');
    const res = await api('/red/run', 'POST', { variant: 'BASE', shield: false, stepDelayMs: 0 });
    assert.equal(res.completedCashouts, 5);
    assert.equal(res.stoppedCashouts, 0);
    assert.equal(res.missedAmount, 1300);

    const metrics = await api('/metrics');
    assert.equal(metrics.lostAmount, 1300);
    assert.equal(metrics.savedAmount, 0);

    const graph = await api('/graph');
    assert.ok(graph.nodes.some((n: any) => n.id === 'AG-007' && n.kind === 'AGENT'));
    assert.ok(graph.nodes.some((n: any) => n.id === 'cust-jonathan' && n.kind === 'LENT'));
    assert.ok(graph.nodes.some((n: any) => n.id === 'cust-sarah' && n.kind === 'LENT'));
    assert.ok(graph.edges.some((e: any) => e.kind === 'CASHOUT' && e.target === 'AG-007'));
  });

  it('2. Normal customers are never blocked with shield ON', async () => {
    await api('/demo/reset', 'POST');
    await api('/demo/shield', 'POST', { enabled: true });

    const customers = await api<any[]>('/illico/accounts');
    const norm01 = customers.find((c) => c.id === 'cust-norm-01');
    assert.ok(norm01);

    const co = await api('/illico/agents/AG-001/cashout', 'POST', {
      customerId: norm01.id,
      amount: 20,
    });
    assert.equal(co.status, 'COMPLETED');
    assert.ok(co.risk.score < 40);

    const metrics = await api('/metrics');
    assert.equal(metrics.falsePositives, 0);
  });

  it('3. Base scenario with shield ON holds cashouts, warns AG-007/victims/lent holders, and awaits 2 approvals', async () => {
    await api('/demo/reset', 'POST');
    const res = await api('/red/run', 'POST', { variant: 'BASE', shield: true, stepDelayMs: 0 });
    assert.equal(res.completedCashouts, 0);
    assert.equal(res.stoppedCashouts, 5);
    assert.equal(res.stoppedAmount, 1300);

    const alerts = await api<any[]>('/alerts');
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].clusterIds.length, 5);
    assert.ok(alerts[0].score >= 70);
    assert.ok(alerts[0].explanation && alerts[0].explanation.length > 10);
    assert.equal(alerts[0].pendingActions.length, 2);

    const actionNames = alerts[0].pendingActions.map((a: any) => a.name).sort();
    assert.deepEqual(actionNames, ['freeze_cluster', 'suspend_agent_float']);

    const notifs = await api<any[]>('/guardian/notifications');
    // Field agent AG-007 warned
    const agentNotifs = notifs.filter((n) => n.target === 'FIELD_AGENT' && n.targetId === 'AG-007');
    assert.ok(agentNotifs.length >= 1);

    // Victims warned (Grâce in Lingala)
    const graceNotif = notifs.find((n) => n.targetId === 'victim-grace' && n.category === 'VICTIM_WARN');
    assert.ok(graceNotif);
    assert.ok(graceNotif.message.includes('nimero'));

    // Jonathan asked in APP, Sarah asked via SMS (never in app!)
    const jonathanNotif = notifs.find((n) => n.targetId === 'cust-jonathan');
    const sarahNotif = notifs.find((n) => n.targetId === 'cust-sarah');
    assert.equal(jonathanNotif.channel, 'APP');
    assert.equal(sarahNotif.channel, 'SMS');

    // Approve both pending actions
    await api(`/alerts/${alerts[0].id}/approve`, 'POST');

    const metrics = await api('/metrics');
    assert.equal(metrics.savedAmount, 1300);
    assert.equal(metrics.frozenAccounts, 5);
    assert.equal(metrics.suspendedAgents, 1);

    // Subsequent cashout on frozen account is BLOCKED
    const blocked = await api('/illico/agents/AG-007/cashout', 'POST', {
      customerId: 'cust-jonathan',
      amount: 50,
    });
    assert.equal(blocked.status, 'BLOCKED');

    // Customer responses: Jonathan confirms LENT, Sarah NOT_RECOGNIZED -> hijacking victim
    const jResp = await api('/guardian/customer/respond', 'POST', {
      notificationId: jonathanNotif.id,
      answer: 'LENT',
    });
    assert.equal(jResp.classification, 'LENT_FROZEN');

    const sResp = await api('/guardian/customer/respond', 'POST', {
      notificationId: sarahNotif.id,
      answer: 'NOT_RECOGNIZED',
    });
    assert.equal(sResp.classification, 'ACCOUNT_HIJACK_VICTIM');
  });

  it('4. Field agent PAID_ANYWAY increments agent risk by +30 and raises AGENT alert', async () => {
    await api('/demo/reset', 'POST');
    await api('/red/run', 'POST', { variant: 'BASE', shield: true, stepDelayMs: 0 });
    const notifs = await api<any[]>('/guardian/notifications');
    const agentNotif = notifs.find((n) => n.target === 'FIELD_AGENT' && n.targetId === 'AG-007');
    assert.ok(agentNotif);

    const agentsBefore = await api<any[]>('/illico/agents');
    const ag007Before = agentsBefore.find((a) => a.code === 'AG-007');

    const resp = await api('/guardian/field-agent/respond', 'POST', {
      notificationId: agentNotif.id,
      answer: 'PAID_ANYWAY',
    });
    assert.equal(resp.agentRisk, ag007Before.risk + 30);

    const alerts = await api<any[]>('/alerts');
    assert.ok(alerts.some((a) => a.entityType === 'AGENT' && a.entityId === 'AG-007'));
  });

  it('5. Learning loop: EVASION passes once -> L1 proposed with 6/6 backtest -> activated -> EVASION #2 blocked', async () => {
    await api('/demo/reset', 'POST');

    // 1st Evasion run passes (only M3=+10 triggers)
    const ev1 = await api('/red/run', 'POST', { variant: 'EVASION', shield: true, stepDelayMs: 0 });
    assert.equal(ev1.completedCashouts, 6);
    assert.equal(ev1.stoppedCashouts, 0);
    assert.ok(ev1.proposedRule, 'Blue should propose learned rule L1');
    assert.equal(ev1.proposedRule.id, 'L1');
    assert.equal(ev1.proposedRule.backtest.fraudCaught, 6);
    assert.equal(ev1.proposedRule.backtest.totalFraud, 6);
    assert.equal(ev1.proposedRule.backtest.falsePositiveRate, 0);
    assert.equal(ev1.proposedRule.backtest.passed, true);

    // Activate L1
    const activated = await api('/rules/L1/activate', 'POST');
    assert.equal(activated.active, true);

    // Replay EVASION -> sync_cashout_accounts_2h catches it starting at 3rd cashout and links graph
    const ev2 = await api('/red/run', 'POST', { variant: 'EVASION', shield: true, stepDelayMs: 0 });
    assert.ok(ev2.stoppedCashouts >= 4, `Expected >= 4 blocked/held cashouts, got ${ev2.stoppedCashouts}`);

    const graph = await api('/graph');
    const flaggedNodes = graph.nodes.filter((n: any) => n.flagged);
    assert.ok(flaggedNodes.length >= 4);
  });

  it('6. POST /red/run validates DTO and supports legacy scenario alias', async () => {
    await api('/demo/reset', 'POST');

    const invalidRes = await fetch(`${baseUrl}/red/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ variant: 'INVALID', shield: true }),
    });
    assert.equal(invalidRes.status, 400);

    const legacyAlias = await api('/red/run', 'POST', {
      scenario: 'BASE',
      shield: false,
      stepDelayMs: 0,
    });
    assert.equal(legacyAlias.scenario, 'BASE');
    assert.equal(legacyAlias.variant, 'BASE');
    assert.equal(legacyAlias.completedCashouts, 5);
    assert.equal(legacyAlias.missedAmount, 1300);

    // Rejouer sans reset : les numéros de téléphone doivent rester uniques.
    const legacyB = await api('/red/run', 'POST', {
      scenario: 'B',
      shield: false,
      stepDelayMs: 0,
    });
    assert.equal(legacyB.scenario, 'B');
    assert.equal(legacyB.completedCashouts, 5);
    assert.equal(legacyB.missedAmount, 1250);
  });
});
