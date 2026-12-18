import { execFile } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  MockEventBus,
  MockFraudLearningPort,
  MockIllicoApi,
} from './mocks/mock-backend.ts';
import type { ScenarioName } from './ports.ts';
import { RedService } from './red.service.ts';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '../../../../');
const TEST_FILE = path.join(__dirname, '__tests__/red.test.ts');

export interface TestRunReport {
  exitCode: number;
  passed: number;
  failed: number;
  total: number;
  durationMs: number;
  output: string;
}

/**
 * Exécute la suite de tests automatisés de l'Agent Rouge et parse le résumé.
 */
export async function runRedTests(): Promise<TestRunReport> {
  const started = Date.now();
  let stdout = '';
  let stderr = '';
  let exitCode = 0;

  try {
    const res = await execFileAsync(process.execPath, ['--test', TEST_FILE], {
      cwd: WORKSPACE_ROOT,
      timeout: 30000,
    });
    stdout = res.stdout;
    stderr = res.stderr;
  } catch (err: unknown) {
    const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
    exitCode = typeof e.code === 'number' ? e.code : 1;
    stdout = e.stdout ?? '';
    stderr = e.stderr ?? e.message ?? '';
  }

  const output = [stdout, stderr].filter(Boolean).join('\n').trim();
  const passMatch = output.match(/ℹ pass (\d+)/);
  const failMatch = output.match(/ℹ fail (\d+)/);
  const totalMatch = output.match(/ℹ tests (\d+)/);

  const passed = passMatch ? Number(passMatch[1]) : 0;
  const failed = failMatch ? Number(failMatch[1]) : 0;
  const total = totalMatch ? Number(totalMatch[1]) : passed + failed;

  return {
    exitCode,
    passed,
    failed,
    total,
    durationMs: Date.now() - started,
    output,
  };
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  body: unknown,
): void {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return (raw ? JSON.parse(raw) : {}) as T;
}

const VALID_SCENARIOS = new Set<ScenarioName>([
  'BASE',
  'EVASION',
  'A',
  'B',
  'A_VARIANT',
  'MONEY_LAUNDERING',
]);
const VALID_VARIANTS = new Set(['BASE', 'EVASION']);

export function createDashboardServer(options?: { stepDelayMs?: number }) {
  const eventBus = new MockEventBus();
  const api = new MockIllicoApi(eventBus);
  const learning = new MockFraudLearningPort(api);
  const red = new RedService({
    api,
    eventBus,
    learning,
    llmEnabled: false,
    stepDelayMs: options?.stepDelayMs ?? 150,
  });

  const getSnapshot = () => {
    const txs = api.transactions;
    const pendingCount = txs.filter((t) => t.status === 'PENDING').length;
    const completedCount = txs.filter(
      (t) => t.status === 'COMPLETED' && t.type !== 'CASHIN',
    ).length;
    const attackedAmount = txs
      .filter((t) => t.type !== 'CASHIN')
      .reduce((sum, t) => sum + t.amount, 0);

    return {
      shieldEnabled: red.shieldEnabled,
      metrics: {
        accountsCount: api.customers.size,
        transactionsCount: txs.length,
        pendingCount,
        completedCount,
        attackedAmount,
      },
      events: eventBus.events.slice(-80).reverse(),
      transactions: txs.slice(-30).reverse(),
    };
  };

  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const method = req.method ?? 'GET';

    if (method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(DASHBOARD_HTML);
      return;
    }

    if (method === 'GET' && url.pathname === '/api/state') {
      sendJson(res, 200, getSnapshot());
      return;
    }

    if (method === 'GET' && (url.pathname === '/api/stream' || url.pathname === '/stream')) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      const unsubscribe = eventBus.subscribe((event) => {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      });
      req.on('close', unsubscribe);
      return;
    }

    if (method === 'POST' && url.pathname === '/api/tests/run') {
      const report = await runRedTests();
      sendJson(res, 200, report);
      return;
    }

    if (
      method === 'POST' &&
      (url.pathname === '/api/red/run' || url.pathname === '/red/run')
    ) {
      try {
        const body = await readJsonBody<{
          variant?: string;
          scenario?: ScenarioName;
          shield?: boolean;
        }>(req);
        if (body.variant !== undefined) {
          if (!VALID_VARIANTS.has(body.variant)) {
            sendJson(res, 400, { error: 'Variante invalide (BASE | EVASION)' });
            return;
          }
          const result = await red.run({
            variant: body.variant as 'BASE' | 'EVASION',
            shield: body.shield ?? red.shieldEnabled,
          });
          sendJson(res, 200, { result, state: getSnapshot() });
          return;
        }
        if (!body.scenario || !VALID_SCENARIOS.has(body.scenario)) {
          sendJson(res, 400, { error: 'Scénario invalide' });
          return;
        }
        const result = await red.run({
          scenario: body.scenario,
          shield: body.shield ?? red.shieldEnabled,
        });
        sendJson(res, 200, { result, state: getSnapshot() });
      } catch (err) {
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : 'Erreur exécution scénario',
        });
      }
      return;
    }

    if (method === 'POST' && (url.pathname === '/api/demo/reset' || url.pathname === '/demo/reset')) {
      api.seed();
      eventBus.clear();
      sendJson(res, 200, getSnapshot());
      return;
    }

    sendJson(res, 404, { error: 'Route introuvable' });
  });
}

const DASHBOARD_HTML = `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>MOKENGELI — Dashboard Agent Rouge</title>
  <style>
    :root {
      --bg: #0b1020;
      --panel: #131a2e;
      --border: #25304d;
      --text: #e6ebf5;
      --muted: #93a1c2;
      --red: #ef4444;
      --green: #22c55e;
      --amber: #f59e0b;
      --blue: #3b82f6;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      padding: 20px;
    }
    header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 16px 20px;
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 12px;
      margin-bottom: 18px;
    }
    .title { font-size: 20px; font-weight: 700; display: flex; align-items: center; gap: 10px; }
    .badge { font-size: 12px; padding: 3px 8px; border-radius: 999px; background: #2d1620; color: #fca5a5; border: 1px solid #7f1d1d; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-bottom: 18px; }
    .kpi {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px;
    }
    .kpi-label { font-size: 12px; color: var(--muted); }
    .kpi-value { font-size: 24px; font-weight: 700; margin-top: 4px; }
    .grid { display: grid; grid-template-columns: 340px 1fr; gap: 18px; }
    @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }
    .card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px;
      margin-bottom: 18px;
    }
    .card h2 { margin: 0 0 12px; font-size: 15px; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }
    .btn-group { display: flex; flex-direction: column; gap: 8px; }
    button {
      cursor: pointer;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px 12px;
      font-size: 14px;
      font-weight: 600;
      color: var(--text);
      background: #1b2440;
      text-align: left;
      transition: background .15s ease;
    }
    button:hover:not(:disabled) { background: #253257; }
    button:disabled { opacity: .55; cursor: wait; }
    .btn-red { border-color: #7f1d1d; background: #3b1219; }
    .btn-red:hover:not(:disabled) { background: #581822; }
    .btn-green { border-color: #14532d; background: #0f3622; }
    .btn-green:hover:not(:disabled) { background: #164e31; }
    .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .pill {
      padding: 6px 10px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 600;
      border: 1px solid var(--border);
      cursor: pointer;
      background: #1b2440;
    }
    .pill.on { background: #0f3622; border-color: #22c55e; color: #86efac; }
    .pill.off { background: #3b1219; border-color: #ef4444; color: #fca5a5; }
    pre {
      background: #080c17;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px;
      overflow-x: auto;
      font-size: 12px;
      line-height: 1.45;
      max-height: 280px;
      margin: 10px 0 0;
    }
    .timeline { display: flex; flex-direction: column; gap: 8px; max-height: 360px; overflow-y: auto; }
    .evt {
      padding: 8px 10px;
      border-radius: 8px;
      background: #0e1426;
      border-left: 4px solid var(--muted);
      font-size: 13px;
      display: flex;
      justify-content: space-between;
      gap: 10px;
    }
    .evt.RED { border-left-color: var(--red); }
    .evt.SYSTEM { border-left-color: var(--blue); }
    .evt-type { font-weight: 700; font-size: 11px; color: var(--muted); }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 8px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 600; }
    .status-PENDING { color: var(--amber); font-weight: 700; }
    .status-COMPLETED { color: var(--green); font-weight: 700; }
  </style>
</head>
<body>
  <header>
    <div class="title">
      <span>🔴 MOKENGELI — Console Agent Rouge</span>
      <span class="badge">SIMULATION</span>
    </div>
    <div class="row">
      <button id="shieldBtn" class="pill on" onclick="toggleShield()">Bouclier : ON</button>
      <button onclick="resetDemo()">↺ Reset</button>
    </div>
  </header>

  <section class="kpis">
    <div class="kpi"><div class="kpi-label">Comptes en base</div><div class="kpi-value" id="kpiAccounts">0</div></div>
    <div class="kpi"><div class="kpi-label">Transactions générées</div><div class="kpi-value" id="kpiTxs">0</div></div>
    <div class="kpi"><div class="kpi-label">En attente d'analyse (PENDING)</div><div class="kpi-value" id="kpiPending">0</div></div>
    <div class="kpi"><div class="kpi-label">Exécutées sans bouclier</div><div class="kpi-value" id="kpiCompleted">0</div></div>
    <div class="kpi"><div class="kpi-label">Montant attaqué</div><div class="kpi-value" id="kpiAttacked">0 $</div></div>
  </section>

  <div class="grid">
    <div>
      <div class="card">
        <h2>Suite de tests automatisés</h2>
        <div class="btn-group">
          <button id="runTestsBtn" class="btn-green" onclick="runTests()">▶ Lancer tous les tests (node --test)</button>
        </div>
        <div id="testSummary" style="margin-top:10px;font-size:13px;color:var(--muted);">Aucun test lancé pour le moment.</div>
        <pre id="testOutput" hidden></pre>
      </div>

      <div class="card">
        <h2>Scénarios d'attaque (Agent Rouge)</h2>
        <div class="btn-group">
          <button class="btn-red" onclick="runScenario('BASE', this, true)">▶ BASE — Réseau de 5 mules (3 phases)</button>
          <button class="btn-red" onclick="runScenario('EVASION', this, true)">▶ EVASION — Retraits synchronisés</button>
          <button onclick="runScenario('A', this)">▶ Scénario A — SIM Swap + Carte (v1)</button>
          <button onclick="runScenario('B', this)">▶ Scénario B — Mules AG-007 (v1)</button>
          <button onclick="runScenario('A_VARIANT', this)">▶ Variante A — Fractionnement (v1)</button>
          <button onclick="runScenario('MONEY_LAUNDERING', this)">▶ Blanchiment (v1)</button>
        </div>
      </div>
    </div>

    <div>
      <div class="card">
        <h2>Chronologie en direct (SSE)</h2>
        <div class="timeline" id="timeline"></div>
      </div>

      <div class="card">
        <h2>Dernières transactions</h2>
        <table>
          <thead><tr><th>ID</th><th>Type</th><th>Montant</th><th>Score</th><th>Statut</th></tr></thead>
          <tbody id="txBody"></tbody>
        </table>
      </div>
    </div>
  </div>

  <script>
    let shield = true;

    function renderState(state) {
      shield = state.shieldEnabled;
      const sb = document.getElementById('shieldBtn');
      sb.textContent = 'Bouclier : ' + (shield ? 'ON' : 'OFF');
      sb.className = 'pill ' + (shield ? 'on' : 'off');

      document.getElementById('kpiAccounts').textContent = state.metrics.accountsCount;
      document.getElementById('kpiTxs').textContent = state.metrics.transactionsCount;
      document.getElementById('kpiPending').textContent = state.metrics.pendingCount;
      document.getElementById('kpiCompleted').textContent = state.metrics.completedCount;
      document.getElementById('kpiAttacked').textContent = state.metrics.attackedAmount + ' $';

      const tl = document.getElementById('timeline');
      tl.innerHTML = '';
      for (const evt of state.events) {
        addEventRow(evt, false);
      }

      const tb = document.getElementById('txBody');
      tb.innerHTML = state.transactions.map((t) =>
        '<tr><td>' + t.id + '</td><td>' + t.type + '</td><td>' + t.amount + ' $</td><td>' + t.riskScore + '</td><td class="status-' + t.status + '">' + t.status + '</td></tr>'
      ).join('');
    }

    function addEventRow(evt, prepend = true) {
      const tl = document.getElementById('timeline');
      const div = document.createElement('div');
      div.className = 'evt ' + evt.actor;
      div.innerHTML = '<div><div class="evt-type">' + evt.actor + ' · ' + evt.type + '</div><div>' + evt.summary + '</div></div>';
      if (prepend) tl.prepend(div);
      else tl.appendChild(div);
    }

    async function refreshState() {
      const res = await fetch('/api/state');
      renderState(await res.json());
    }

    function toggleShield() {
      shield = !shield;
      const sb = document.getElementById('shieldBtn');
      sb.textContent = 'Bouclier : ' + (shield ? 'ON' : 'OFF');
      sb.className = 'pill ' + (shield ? 'on' : 'off');
    }

    async function resetDemo() {
      const res = await fetch('/api/demo/reset', { method: 'POST' });
      renderState(await res.json());
    }

    async function runScenario(scenario, btn, useVariant = false) {
      btn.disabled = true;
      try {
        const payload = useVariant ? { variant: scenario, shield } : { scenario, shield };
        const res = await fetch('/api/red/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data.state) renderState(data.state);
      } finally {
        btn.disabled = false;
      }
    }

    async function runTests() {
      const btn = document.getElementById('runTestsBtn');
      const summary = document.getElementById('testSummary');
      const pre = document.getElementById('testOutput');
      btn.disabled = true;
      summary.textContent = 'Exécution des tests en cours...';
      try {
        const res = await fetch('/api/tests/run', { method: 'POST' });
        const report = await res.json();
        summary.innerHTML = report.exitCode === 0
          ? '<span style="color:#22c55e;font-weight:700;">✔ ' + report.passed + '/' + report.total + ' tests réussis (' + report.durationMs + ' ms)</span>'
          : '<span style="color:#ef4444;font-weight:700;">✖ ' + report.failed + ' échec(s) sur ' + report.total + ' (' + report.durationMs + ' ms)</span>';
        pre.hidden = false;
        pre.textContent = report.output;
      } finally {
        btn.disabled = false;
      }
    }

    const es = new EventSource('/api/stream');
    es.onmessage = (m) => addEventRow(JSON.parse(m.data), true);
    refreshState();
  </script>
</body>
</html>`;

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const port = Number(process.env.PORT ?? 3030);
  const server = createDashboardServer();
  server.listen(port, () => {
    console.log(`Dashboard Agent Rouge prêt sur http://localhost:${port}`);
  });
}
