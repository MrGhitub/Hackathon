// Tests du module Bleu/Vert sur le backend de l'équipe. Base SQLite séparée (bv-test.db) :
// ce fichier peut tourner en même temps que api.e2e.spec.ts sans le gêner.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { INestApplication } from '@nestjs/common';

let app: INestApplication;
let baseUrl = '';

async function api<T = any>(p: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`${baseUrl}${p}`, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${method} ${p}: ${text}`);
  return text ? (JSON.parse(text) as T) : ({} as T);
}

const attack = (name: string, shield: boolean) => api('/red/defense/run', 'POST', { attack: name, shield, stepDelayMs: 0 });

describe('MOKENGELI Bleu/Vert (ajouts sur le backend de main)', () => {
  before(async () => {
    const root = path.resolve(__dirname, '../..');
    process.env.DATABASE_URL = 'file:./bv-test.db';
    process.env.LLM_ENABLED = 'false';
    process.env.LEVEL2_DELAY_SEC = '1';
    execSync('npx prisma db push --skip-generate --accept-data-loss', { cwd: root, env: process.env, stdio: 'ignore' });
    // import après le réglage de DATABASE_URL
    const { NestFactory } = await import('@nestjs/core');
    const { AppModule } = await import('../src/app.module');
    app = await NestFactory.create(AppModule, { logger: ['error'] });
    await app.listen(0);
    const addr = app.getHttpServer().address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 3001}`;
  });

  after(async () => { await app.close(); });

  it('1. La remise à zéro charge la politique par défaut et l’historique (console déjà remplie)', async () => {
    await api('/bv/reset', 'POST', {});
    const pbs = await api<any[]>('/bv/playbooks');
    assert.deepEqual(pbs.map((p) => p.status), ['ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE']);
    const alerts = await api<any[]>('/bv/alerts');
    assert.ok(alerts.length >= 5, 'incidents historiques visibles');
    const accounts = await api<any[]>('/illico/accounts');
    assert.ok(accounts.length >= 80);
  });

  it('2. Réseau de mules de l’équipe : niveau 3, playbooks PB-01/PB-02, gel validé puis annulé', async () => {
    await api('/bv/reset', 'POST', { history: false });
    const run = await api('/red/run', 'POST', { variant: 'BASE', shield: true, stepDelayMs: 0 });
    assert.equal(run.stoppedAmount, 1300);
    await new Promise((r) => setTimeout(r, 500));
    const [a] = await api<any[]>('/bv/alerts');
    assert.equal(a.severity, 3);
    assert.equal(a.escalated, true);
    assert.deepEqual([...a.playbooks].sort(), ['PB-01', 'PB-02']);
    assert.deepEqual(a.actions.filter((x: any) => x.status === 'PENDING').map((x: any) => x.level), [3, 3]);
    assert.ok(a.executed.some((l: any) => l.name === 'hold_transactions'));
    await api(`/bv/alerts/${a.id}/approve`, 'POST', {});
    const m = await api('/bv/metrics');
    assert.equal(m.frozenAccounts, 5);
    assert.equal(m.suspendedAgents, 1);
    const freeze = (await api<any[]>('/bv/actions')).find((l) => l.name === 'freeze_cluster');
    assert.ok(freeze.reversible);
    await api(`/bv/actions/${freeze.id}/rollback`, 'POST', { note: 'test' });
    assert.equal((await api('/bv/metrics')).frozenAccounts, 0);
    const rep = await api(`/bv/alerts/${a.id}/report`);
    assert.match(rep.markdown, /Rapport d'incident/);
    const cop = await api('/bv/copilot', 'POST', { question: 'Pourquoi le compte de Sarah est bloqué ?' });
    assert.match(cop.answer, /Sarah/);
  });

  it('3. Ferme de comptes sur émulateur : tout passe bouclier OFF, rien ne passe bouclier ON', async () => {
    await api('/bv/reset', 'POST', { history: false });
    assert.equal((await attack('DEVICE_FARM', false)).passedAmount, 800);
    await api('/bv/reset', 'POST', { history: false });
    const on = await attack('DEVICE_FARM', true);
    assert.equal(on.passedAmount, 0);
    assert.ok(on.detections.some((d: string) => /émulé/.test(d)));
  });

  it('4. Faux agent Rawbank : « Est-ce une arnaque ? » arrête les victimes qui annulent', async () => {
    await api('/bv/reset', 'POST', { history: false });
    assert.equal((await attack('SOCIAL_ENGINEERING', false)).passedAmount, 900);
    const on = await attack('SOCIAL_ENGINEERING', true);
    assert.equal(on.stoppedAmount, 600);
    assert.equal(on.passedAmount, 300);
    const notes = await api<any[]>('/bv/notifications');
    const scam = notes.find((n) => n.kind === 'SCAM_CHECK');
    assert.deepEqual(scam.choices.map((c: any) => c.value), ['CANCEL_SCAM', 'CONFIRM']);
  });

  it('5. Compte volé vidé en petits montants : le plafond 24 h couvre tous les nouveaux bénéficiaires', async () => {
    await api('/bv/reset', 'POST', { history: false });
    assert.equal((await attack('COOLING_BYPASS', false)).passedAmount, 735);
    const on = await attack('COOLING_BYPASS', true);
    assert.equal(on.passedAmount, 95);
  });

  it('6. Mule déjà signalée : la réputation déclenche la confirmation, aucune victime ne paie', async () => {
    await api('/bv/reset', 'POST', { history: false });
    assert.equal((await attack('MULE_REPUTATION', false)).passedAmount, 600);
    assert.equal((await attack('MULE_REPUTATION', true)).passedAmount, 0);
  });

  it('7. Attaque inconnue refusée (400)', async () => {
    const res = await fetch(`${baseUrl}/red/defense/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ attack: 'X' }) });
    assert.equal(res.status, 400);
  });
});
