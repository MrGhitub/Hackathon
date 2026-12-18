// Tests minimaux (spec §17), LLM coupé, sans délai entre les étapes.
process.env.DATABASE_URL = 'file:./test.db';
process.env.STEP_DELAY_MS = '0';
process.env.LLM_ENABLED = 'false';
process.env.SEED_HISTORY = 'false'; // base minimale : les comptages des tests en dépendent
process.env.LEVEL2_DELAY_SEC = '3600'; // le niveau 2 est déclenché à la main dans les tests

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import path from 'node:path';

/* eslint-disable @typescript-eslint/no-var-requires */
execSync('npx prisma db push --skip-generate', { cwd: path.join(__dirname, '../..'), env: { ...process.env }, stdio: 'ignore' });
require('reflect-metadata');
const { Test } = require('@nestjs/testing');
const { AppModule } = require('../app.module');
const { PrismaService } = require('../prisma.service');
const { RedService } = require('../red/red.service');
const { IllicoService } = require('../illico/illico.service');
const { ShieldService } = require('../illico/shield.service');
const { AlertsService } = require('../alerts/alerts.service');
const { AlertsController } = require('../alerts/alerts.controller');
const { GuardianService } = require('../guardian/guardian.service');
const { GraphService } = require('../graph/graph.service');
const { MetricsService } = require('../metrics/metrics.service');
const { RulesService } = require('../rules/rules.service');
const { BlueService } = require('../blue/blue.service');
const { DemoController } = require('../demo/demo.controller');
const { ActionsService } = require('../actions/actions.service');
const { PolicyService } = require('../policy/policy.service');
const { PlaybooksService } = require('../policy/playbooks.service');
const { ProfilesService } = require('../profiles/profiles.service');
const fs = require('node:fs');
const { ReportService } = require('../reports/report.service');
const { CopilotService } = require('../copilot/copilot.service');

let app: any, prisma: any, red: any, demo: any;
const get = (t: any) => app.get(t);

before(async () => {
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = mod.createNestApplication();
  await app.init();
  prisma = get(PrismaService); red = get(RedService); demo = get(DemoController);
});
after(async () => { await app.close(); });

const cashouts = (runId: string) => prisma.transaction.findMany({ where: { scenarioRunId: runId, type: 'CASHOUT' }, orderBy: { createdAt: 'asc' } });

test('Base, bouclier OFF : les 5 retraits passent (1 300 $), graphe complet', async () => {
  await demo.reset();
  const { runId } = red.start({ variant: 'BASE', shield: false });
  await red.wait();
  const txs = await cashouts(runId);
  assert.equal(txs.length, 5);
  assert.ok(txs.every((t: any) => t.status === 'COMPLETED'));
  assert.equal(txs.reduce((s: number, t: any) => s + t.amount, 0), 1300);
  const g = await get(GraphService).graph();
  assert.equal(g.nodes.filter((n: any) => n.kind === 'MULE' || n.kind === 'LENT').length, 5);
  assert.equal(g.nodes.filter((n: any) => n.kind === 'VICTIM').length, 3);
  assert.ok(g.nodes.some((n: any) => n.kind === 'AGENT' && n.label.startsWith('AG-007')));
});

test('Base, bouclier ON : 1er retrait HOLD, groupe de 5 en rouge, AG-007 alerté, 2 actions en attente', async () => {
  await demo.reset();
  const { runId } = red.start({ variant: 'BASE', shield: true });
  await red.wait();
  const txs = await cashouts(runId);
  const [m1, m2, m3, jon, sarah] = txs;
  assert.equal(m1.riskScore, 80, 'Mule 1 = 80');
  assert.deepEqual(JSON.parse(m1.reasons).map((r: any) => r.ruleId).sort(), ['M3', 'M4', 'M5', 'M7']);
  assert.ok(jon.riskScore >= 70 && !JSON.parse(jon.reasons).some((r: any) => r.ruleId === 'M3'), `Jonathan ${jon.riskScore}`);
  assert.equal(sarah.riskScore, 90, 'Sarah = 90');
  assert.ok(txs.every((t: any) => t.status !== 'COMPLETED'), 'aucun cash ne sort');
  const alerts = await get(AlertsService).list();
  const main = alerts.find((a: any) => a.entityType === 'TRANSACTION');
  assert.equal(main.cluster.length, 5);
  // niveau 3 : gel du réseau et suspension de l'agent attendent un ingénieur ; l'alerte est relayée
  const pend3 = main.actions.filter((a: any) => a.status === 'PENDING' && a.level === 3).map((a: any) => a.name).sort();
  assert.deepEqual(pend3, ['freeze_cluster', 'suspend_agent_float']);
  assert.equal(main.severity, 3);
  assert.ok(main.escalated);
  // niveau 2 : gel du compte de Jonathan, seul à l'échéance si personne ne décide
  const pend2 = main.actions.filter((a: any) => a.status === 'PENDING' && a.level === 2);
  assert.deepEqual(pend2.map((a: any) => [a.name, a.args.customerId]), [['freeze_account', 'cust-jonathan']]);
  assert.ok(pend2[0].autoAt);
  // niveau 1 : le compte de Sarah (repris sur un nouveau téléphone) est gelé tout de suite, annulable
  assert.equal(sarah.status, 'BLOCKED');
  assert.equal((await prisma.customer.findUnique({ where: { id: 'cust-sarah' } })).status, 'FROZEN');
  const l1 = main.executed.find((x: any) => x.name === 'freeze_account');
  assert.ok(l1 && l1.level === 1 && l1.mode === 'AUTO' && l1.reversible && l1.playbookId === 'PB-04');
  assert.deepEqual([...main.playbooks].sort(), ['PB-01', 'PB-02', 'PB-03', 'PB-04']);
  assert.ok(main.explanation?.includes('5 comptes liés'));
  const g = await get(GraphService).graph();
  assert.equal(g.nodes.filter((n: any) => (n.kind === 'MULE' || n.kind === 'LENT') && n.flagged).length, 5);
  const ag = await get(GuardianService).list('FIELD_AGENT', 'AG-007');
  assert.ok(ag.length >= 1 && ag[0].message.includes('Ne remettez pas'));
  const vict = await prisma.notification.count({ where: { kind: 'VICTIM' } });
  assert.equal(vict, 3);
  const sms = await prisma.notification.findFirst({ where: { targetId: 'cust-sarah' } });
  assert.equal(sms.channel, 'SMS', 'Sarah jamais dans l\'app');
  const jn = await prisma.notification.findFirst({ where: { targetId: 'cust-jonathan' } });
  assert.equal(jn.channel, 'APP');
});

test("Niveau 2 : sans décision d'un ingénieur, l'IA gèle Jonathan à l'échéance", async () => {
  await prisma.pendingAction.updateMany({ where: { level: 2, status: 'PENDING' }, data: { autoAt: new Date(Date.now() - 1000) } });
  assert.equal(await get(ActionsService).sweep(), 1);
  assert.equal((await prisma.customer.findUnique({ where: { id: 'cust-jonathan' } })).status, 'FROZEN');
  const log = await prisma.actionLog.findFirst({ where: { name: 'freeze_account', mode: 'AFTER_DELAY' } });
  assert.ok(log && log.level === 2);
});

test('Validation : 5 comptes gelés, AG-007 suspendu, retraits refusés, KPI à jour', async () => {
  const main = (await get(AlertsService).list()).find((a: any) => a.entityType === 'TRANSACTION');
  await get(AlertsController).approve(main.id, {});
  assert.equal(await prisma.customer.count({ where: { status: 'FROZEN' } }), 5);
  assert.equal((await prisma.fieldAgent.findUnique({ where: { code: 'AG-007' } })).status, 'SUSPENDED');
  const m = await get(MetricsService).get();
  assert.equal(m.savedUsd, 1300);
  assert.equal(m.frozenAccounts, 5);
  const r = await get(IllicoService).cashout('AG-007', { customerId: 'cust-01', amount: 10 });
  assert.equal(r.status, 'BLOCKED', 'float suspendu');
  const frozen = await prisma.customer.findFirst({ where: { status: 'FROZEN' } });
  const r2 = await get(IllicoService).cashout('AG-008', { customerId: frozen.id, amount: 1 });
  assert.equal(r2.status, 'BLOCKED', 'compte gelé');
});

test('Réponses : victime arnaquée, Jonathan a prêté, Sarah ne reconnaît pas', async () => {
  const g = get(GuardianService);
  const papy = await prisma.notification.findFirst({ where: { targetId: 'victim-papy', kind: 'VICTIM' } });
  const r = await g.customerRespond(papy.id, 'SCAMMED');
  assert.equal(r.recoverable, 550);
  const jon = await prisma.notification.findFirst({ where: { targetId: 'cust-jonathan', kind: 'LENT_APP' } });
  await g.customerRespond(jon.id, 'LENT');
  assert.equal((await prisma.customer.findUnique({ where: { id: 'cust-jonathan' } })).status, 'FROZEN');
  const sarah = await prisma.notification.findFirst({ where: { targetId: 'cust-sarah', kind: 'LENT_SMS' } });
  const s = await g.customerRespond(sarah.id, 'NOT_RECOGNIZED');
  assert.equal(s.requalified, 'ACCOUNT_TAKEOVER');
});

test("Annulation : l'ingénieur dégèle Sarah, rétablit AG-007 et libère son retrait", async () => {
  const actions = get(ActionsService);
  const logs = await actions.list();
  const sarahFreeze = logs.find((l: any) => l.name === 'freeze_account' && l.args.customerId === 'cust-sarah');
  await actions.rollback(sarahFreeze.id, 'Sarah confirme avoir été piratée, compte récupéré en agence');
  assert.equal((await prisma.customer.findUnique({ where: { id: 'cust-sarah' } })).status, 'ACTIVE');
  const tx = await prisma.transaction.findFirst({ where: { customerId: 'cust-sarah', type: 'CASHOUT', isFraud: true } });
  assert.equal(tx.status, 'HELD', 'le retrait bloqué par le gel redevient « en attente »');
  const susp = (await actions.list()).find((l: any) => l.name === 'suspend_agent_float');
  await actions.rollback(susp.id);
  assert.equal((await prisma.fieldAgent.findUnique({ where: { code: 'AG-007' } })).status, 'ACTIVE');
  const hold = (await prisma.actionLog.findMany({ where: { name: 'hold_transactions', status: 'DONE' } })).find((l: any) => JSON.parse(l.undo).txIds.includes(tx.id));
  await actions.rollback(hold.id);
  assert.equal((await prisma.transaction.findUnique({ where: { id: tx.id } })).status, 'COMPLETED');
  await assert.rejects(() => actions.rollback(hold.id), /déjà annulée/);
  const msg = (await actions.list()).find((l: any) => l.name === 'notify_victims');
  assert.equal(msg.reversible, false);
  await assert.rejects(() => actions.rollback(msg.id), /pas annulable/);
  assert.ok((await prisma.event.count({ where: { type: 'ACTION_ROLLED_BACK' } })) === 3);
});

test("« J'ai déjà payé » : score de l'agent +30, nouvelle alerte AGENT", async () => {
  await demo.reset();
  get(ShieldService).enabled = true;
  const illico = get(IllicoService);
  // un retrait suspect isolé pour obtenir une alerte sur le téléphone de l'agent
  const { runId } = red.start({ variant: 'BASE', shield: true });
  await red.wait();
  const n = await prisma.notification.findFirst({ where: { target: 'FIELD_AGENT', targetId: 'AG-007' }, orderBy: { createdAt: 'asc' } });
  const before = (await prisma.fieldAgent.findUnique({ where: { code: 'AG-007' } })).risk;
  await get(GuardianService).fieldAgentRespond(n.id, 'PAID_ANYWAY');
  const after = (await prisma.fieldAgent.findUnique({ where: { code: 'AG-007' } })).risk;
  assert.equal(after - before, 30);
  assert.ok((await prisma.alert.count({ where: { entityType: 'AGENT' } })) === 1);
  void illico; void runId;
});

test('Évasion : passe au 1er essai, règle proposée et testée, activée, bloquée au 2e essai', async () => {
  await demo.reset();
  const run1 = red.start({ variant: 'EVASION', shield: true });
  await red.wait();
  const t1 = await cashouts(run1.runId);
  assert.equal(t1.length, 6);
  assert.ok(t1.every((t: any) => t.status === 'COMPLETED'), `scores ${t1.map((t: any) => t.riskScore)}`);
  assert.equal(new Set(t1.map((t: any) => t.agentCode)).size, 3);
  const rules = await get(RulesService).list();
  const l1 = rules.find((r: any) => r.id === 'L1');
  assert.ok(l1 && !l1.active);
  assert.equal(l1.backtest.fraudCaught, 6);
  assert.equal(l1.backtest.fraudTotal, 6);
  assert.ok(l1.backtest.falsePositiveRate < 0.05);
  const learn = (await get(AlertsService).list()).find((a: any) => a.actions.some((x: any) => x.name === 'activate_rule'));
  await get(AlertsController).approve(learn.id, {});
  assert.ok((await prisma.rule.findUnique({ where: { id: 'L1' } })).active);
  const run2 = red.start({ variant: 'EVASION', shield: true });
  await red.wait();
  const t2 = await cashouts(run2.runId);
  assert.equal(t2.length, 6);
  assert.ok(t2.every((t: any) => t.status !== 'COMPLETED'), `rejeu : ${t2.map((t: any) => `${t.status}/${t.riskScore}`)}`);
  const g = await get(GraphService).graph();
  assert.ok(g.nodes.filter((n: any) => n.kind === 'MULE' && n.flagged).length >= 6, 'le graphe relie les mules de la variante');
});

test('15 clients normaux : aucun bloqué', async () => {
  await demo.reset();
  get(ShieldService).enabled = true;
  const illico = get(IllicoService);
  for (let i = 1; i <= 15; i++) {
    const r = await illico.cashout('AG-002', { customerId: `cust-${String(i).padStart(2, '0')}`, amount: 30 });
    assert.equal(r.status, 'COMPLETED', `client ${i}`);
  }
  await get(BlueService).idle();
  assert.equal(await prisma.alert.count(), 0);
});

test('Politique importée (sans IA) : 6 playbooks lus, doublons et passages sans seuil signalés', async () => {
  await demo.reset();
  for (const p of await prisma.policy.findMany({ where: { NOT: { id: 'POL-DEFAUT' } } })) await get(PolicyService).remove(p.id);
  const text = fs.readFileSync(path.join(__dirname, '../../../../docs/politique-securite-v2.md'), 'utf8');
  const r = await get(PolicyService).upload({ name: 'Politique v2', text });
  assert.equal(r.mode, 'PARSER');
  assert.equal(r.playbooks.length, 4, 'les règles 1 et 2 existent déjà (PB-01, PB-02)');
  assert.ok(r.skipped.some((x: any) => /déjà couvert par PB-01/.test(x.reason)));
  assert.ok(r.skipped.some((x: any) => /Formation/.test(x.section)));
  const pbs = await get(PlaybooksService).list();
  const zone = pbs.find((p: any) => p.name.startsWith('Montant inhabituel'));
  assert.equal(zone.status, 'PROPOSED');
  assert.equal(zone.severity, 2);
  assert.deepEqual(zone.actions, ['hold_transactions', 'ask_account_holders', 'freeze_account']);
  // un ingénieur l'active : un client normal qui retire soudain une grosse somme dans une zone inconnue est arrêté (niveau 2)
  await get(PlaybooksService).setStatus(zone.id, 'ACTIVE');
  get(ShieldService).enabled = true;
  const rich = await prisma.customer.findFirst({ where: { id: { startsWith: 'cust-' }, role: 'CUSTOMER', balance: { gte: 200 } }, orderBy: { balance: 'desc' } });
  const res = await get(IllicoService).cashout('AG-008', { customerId: rich.id, amount: Math.floor(rich.balance) });
  await get(BlueService).idle();
  assert.equal(res.status, 'HELD');
  const alert = (await get(AlertsService).list())[0];
  assert.equal(alert.severity, 2);
  assert.ok(alert.playbooks.includes(zone.id));
  assert.ok(alert.actions.some((a: any) => a.name === 'freeze_account' && a.level === 2 && a.status === 'PENDING'));
  const prof = await get(ProfilesService).get(rich.id);
  assert.ok(prof.deviation >= 30 && prof.signals.some((x: string) => /zone jamais/.test(x)), `écart ${prof.deviation}`);
  await get(PlaybooksService).setStatus(zone.id, 'DISABLED');
});

test('Politique en PDF : le texte est extrait', async (t) => {
  const pdf = path.join(__dirname, '../../../../docs/politique-securite-v2.pdf');
  if (!fs.existsSync(pdf)) return t.skip('PDF absent');
  const txt = await get(PolicyService).extractText({ originalname: 'politique.pdf', mimetype: 'application/pdf', buffer: fs.readFileSync(pdf) });
  assert.ok(/Montant inhabituel/.test(txt) && /niveau 2/.test(txt));
});

test("Empreinte d'appareil : téléphone déjà utilisé ou émulateur → alerte niveau 2", async () => {
  await demo.reset();
  get(ShieldService).enabled = true;
  const illico = get(IllicoService);
  await illico.createAccount({ name: 'Compte Bis', phone: '+243899999001', deviceId: 'dev-01' });
  await illico.createAccount({ name: 'Compte Emu', phone: '+243899999002', deviceId: 'emu-5554' });
  const al = (await get(AlertsService).list()).filter((a: any) => a.entityType === 'DEVICE');
  assert.equal(al.length, 2);
  assert.ok(al.every((a: any) => a.severity === 2));
  assert.ok(al.some((a: any) => a.reasons.some((r: any) => r.ruleId === 'EMULATEUR')));
  const bis = await prisma.customer.findFirst({ where: { name: 'Compte Bis' } });
  const prof = await get(ProfilesService).get(bis.id);
  assert.equal(prof.features.device_shared_accounts, 2);
});

test('Réputation, « Est-ce une arnaque ? », délai de sécurité', async () => {
  await demo.reset();
  const { runId } = red.start({ variant: 'BASE', shield: false });
  await red.wait(); void runId;
  const illico = get(IllicoService);
  const mule = await prisma.customer.findFirst({ where: { name: 'Mule 1' } });
  const rep = await illico.reputation(mule.phone);
  assert.ok(rep.score >= 60, `réputation mule ${rep.score}`);
  const rich = await prisma.customer.findFirst({ where: { id: { startsWith: 'cust-' }, role: 'CUSTOMER', balance: { gte: 200 } }, orderBy: { balance: 'desc' } });
  const before = rich.balance;
  // appel il y a 2 min, 1er envoi de 150 $ vers un inconnu → confirmation demandée, argent bloqué
  const r = await illico.transfer({ fromCustomerId: rich.id, toPhone: mule.phone, amount: 150, callEndedMinutesAgo: 2 });
  assert.equal(r.status, 'CONFIRM_REQUIRED');
  const n = await prisma.notification.findUnique({ where: { id: r.notificationId } });
  assert.equal(n.kind, 'SCAM_CHECK');
  assert.ok(/Est-ce une arnaque/.test(n.message) && /déjà signalé/.test(n.message));
  const c = await get(GuardianService).customerRespond(n.id, 'CANCEL_SCAM');
  assert.equal(c.status, 'CANCELLED');
  assert.equal((await prisma.customer.findUnique({ where: { id: rich.id } })).balance, before);
  const other = await prisma.customer.findFirst({ where: { name: 'Mule 2' } }); // jamais payé par ce client
  // délai de sécurité : 100 $ maximum sur 24 h vers un nouveau bénéficiaire
  get(ShieldService).cooling = true;
  assert.equal((await illico.transfer({ fromCustomerId: rich.id, toPhone: other.phone, amount: 150 })).status, 'CAPPED');
  assert.equal((await illico.transfer({ fromCustomerId: rich.id, toPhone: other.phone, amount: 60 })).status, 'COMPLETED');
  const capped = await illico.transfer({ fromCustomerId: rich.id, toPhone: other.phone, amount: 50 });
  assert.equal(capped.status, 'CAPPED');
  assert.equal(capped.allowed, 40);
  get(ShieldService).cooling = false;
});

test("Rapport d'incident et copilote ingénieur", async () => {
  await demo.reset();
  red.start({ variant: 'BASE', shield: true });
  await red.wait();
  const main = (await get(AlertsService).list()).find((a: any) => a.entityType === 'TRANSACTION');
  const rep = await get(ReportService).build(main.id);
  for (const h of ['## 1. Résumé', '## 4. Preuves', '## 5. Actions', '## 6. Chronologie', 'PB-04', 'SIMULATION']) assert.ok(rep.markdown.includes(h), h);
  const a = await get(CopilotService).ask('Pourquoi le compte de Sarah est bloqué ?');
  assert.equal(a.mode, 'SANS_IA');
  assert.ok(/Sarah/.test(a.answer) && /gelé/.test(a.answer) && /PB-04/.test(a.answer), a.answer);
  const b = await get(CopilotService).ask('Pourquoi AG-007 est suspendu ?');
  assert.ok(/AG-007/.test(b.answer), b.answer);
  const g = await get(CopilotService).ask('Résume la situation');
  assert.ok(/alerte/.test(g.answer));
});

test('/demo/reset : retour à zéro complet', async () => {
  await demo.reset();
  assert.equal(await prisma.alert.count(), 0);
  assert.equal(await prisma.customer.count({ where: { status: 'FROZEN' } }), 0);
  assert.equal(await prisma.transaction.count({ where: { isFraud: true } }), 0);
  assert.equal(await prisma.customer.count(), 26); // 15 clients + 2 comptes prêtés + 3 victimes + 6 expéditeurs de la variante
  assert.equal(await prisma.actionLog.count(), 0);
  assert.equal(await prisma.playbook.count({ where: { id: { in: ['PB-01', 'PB-02', 'PB-03', 'PB-04'] }, status: 'ACTIVE' } }), 4);
});
