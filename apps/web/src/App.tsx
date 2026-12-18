import { useCallback, useEffect, useRef, useState } from 'react';
import type { GraphEdge, GraphNode } from '@mokengeli/shared';
import { api, type User, type ActionLog, type Alert, type Metrics, type Notification, type Playbook, type Policy, type Rule } from './api';
import { EngineerAlerts } from './views/EngineerAlerts';
import { PolicyPage } from './views/PolicyPage';
import { ProfilesPage } from './views/ProfilesPage';
import { ActionsJournal } from './views/ActionsJournal';
import { GuardianLab } from './views/GuardianLab';
import { XdrIncidents, type LastRun } from './views/XdrIncidents';
import { Copilot } from './components/Copilot';
import { useStream } from './hooks/useStream';

type View = 'surveillance' | 'alertes' | 'politique' | 'profils' | 'guardian' | 'journal';
const VIEWS: { id: View; label: string }[] = [
  { id: 'surveillance', label: 'Incidents' }, { id: 'alertes', label: 'Alertes' }, { id: 'politique', label: 'Politique' },
  { id: 'profils', label: 'Scores' }, { id: 'guardian', label: 'Labo Guardian' }, { id: 'journal', label: 'Journal' },
];
const viewFromHash = (): View => (VIEWS.find((v) => `#${v.id}` === window.location.hash)?.id ?? 'surveillance');

export default function App({ user, onLogout }: { user: User; onLogout: () => void }) {
  const { events, online, tick } = useStream();
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [graph, setGraph] = useState<{ nodes: GraphNode[]; edges: GraphEdge[] }>({ nodes: [], edges: [] });
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [notes, setNotes] = useState<Notification[]>([]);
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [error, setError] = useState('');
  const [view, setView] = useState<View>(viewFromHash());
  const [playbooks, setPlaybooks] = useState<Playbook[]>([]);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [logs, setLogs] = useState<ActionLog[]>([]);
  const [selAlert, setSelAlert] = useState<string | null>(null);
  const [lastRun, setLastRun] = useState<LastRun | null>(null);
  useEffect(() => { const f = () => setView(viewFromHash()); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  const go = (v: View) => { window.location.hash = v; setView(v); };

  // un seul rafraîchissement à la fois ; s'il en arrive un pendant ce temps, on en refait un seul à la fin
  const inFlight = useRef(false); const again = useRef(false);
  const refresh = useCallback(async () => {
    if (inFlight.current) { again.current = true; return; }
    inFlight.current = true;
    try {
      const [m, g, a, r, n, h, pb, po, lg] = await Promise.all([api.metrics(), api.graph(), api.alerts(), api.rules(), api.notifications(), api.health(),
        api.playbooks(), api.policies(), api.actions()]);
      setMetrics(m); setGraph(g); setAlerts(a); setRules(r); setNotes(n); if (h.scenario) setRunning(true); setPlaybooks(pb); setPolicies(po); setLogs(lg);
    } catch { /* API hors ligne : le bandeau le signale */ }
    finally { inFlight.current = false; if (again.current) { again.current = false; setTimeout(() => refresh(), 50); } }
  }, []);
  useEffect(() => { refresh(); }, [tick, refresh]);
  // rafraîchissement régulier pendant un scénario ou tant qu'une action de niveau 2 attend son échéance
  const waitingL2 = alerts.some((a) => a.actions.some((x) => x.status === 'PENDING' && x.level === 2));
  useEffect(() => { if (!running && !waitingL2) return; const t = setInterval(refresh, 2000); return () => clearInterval(t); }, [running, waitingL2, refresh]);

  const act = async (fn: () => Promise<unknown>, label = 'Action en cours…') => {
    setBusy(true); setBusyLabel(label); setError('');
    try { await fn(); } catch (e: any) { setError(e.message); } finally { setBusy(false); setBusyLabel(''); refresh(); }
  };

  const learned = rules.filter((r) => r.source === 'LEARNED');
  const decide = (id: string, actionId: string, ok: boolean) => act(() => (ok ? api.approve(id, actionId) : api.reject(id, actionId)), ok ? 'Exécution de l’action…' : 'Refus de l’action…');
  const rollback = (id: string, note: string) => act(() => api.rollback(id, note || undefined), 'Annulation de l’action…');
  const openCount = alerts.filter((a) => a.status === 'OPEN').length;
  const escalated = alerts.filter((a) => a.status === 'OPEN' && a.escalated).length;
  const proposedPb = playbooks.filter((p) => p.status === 'PROPOSED').length;

  return (
    <div className="flex h-screen flex-col">
      {(busy || running) && (
        <>
          <div className="fixed inset-x-0 top-0 z-50 h-[3px] overflow-hidden bg-brand/20"><div className="mk-progress h-full w-1/3 bg-brand" /></div>
          <div role="status" className="fixed bottom-10 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-[#24272C]/95 px-4 py-2 text-sm font-bold shadow-xl">
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-brand border-t-transparent" />{busyLabel || (running ? 'Attaque en cours…' : 'Action en cours…')}
          </div>
        </>
      )}
      <header className="flex h-[52px] items-stretch border-b border-black bg-[#24272C] shadow-[0_2px_0_#D93A3A]">
        <div className="flex items-center gap-2.5 px-5">
          <svg width="22" height="25" viewBox="0 0 30 34" aria-hidden><path d="M15 1 28 6v10c0 8-5.6 14.4-13 17C7.6 30.4 2 24 2 16V6z" fill="#2F7BF5" /><path d="m9 17 4 4 8-9" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <div className="leading-none"><div className="whitespace-nowrap text-[16px] font-black tracking-[0.15em]">MOKENGELI</div><div className="mt-0.5 whitespace-nowrap text-[8px] font-bold tracking-[0.15em] text-dim">ANTI-FRAUDE MOBILE MONEY</div></div>
          <span className="ml-2 whitespace-nowrap rounded bg-hi px-1.5 py-0.5 text-[10px] font-black tracking-widest text-white">SIMULATION</span>
          {metrics?.database && <span title={`Base ${metrics.database.engine}`} className={`whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px] font-black ${metrics.database.label === 'TEST' ? 'border-med/60 text-med' : 'border-ok/60 text-ok'}`}>BASE {metrics.database.label}</span>}
        </div>
        <nav className="ml-4 flex items-stretch">
          {VIEWS.map((v) => (
            <button key={v.id} onClick={() => go(v.id)} className={`flex items-center whitespace-nowrap px-3 text-[13.5px] ${view === v.id ? 'bg-[#3A4049] font-bold text-white' : 'text-[#C9CDD2] hover:bg-[#2E3137]'}`}>
              {v.label}
              {v.id === 'alertes' && openCount > 0 && <span className={`ml-1.5 rounded-full px-1.5 text-[11px] font-black ${escalated ? 'bg-hi text-white' : 'bg-panel2 text-mute'}`}>{openCount}</span>}
              {v.id === 'politique' && proposedPb > 0 && <span className="ml-1.5 rounded-full bg-med px-1.5 text-[11px] font-black text-black">{proposedPb}</span>}
              <span className="ml-1 text-[9px] opacity-60">▾</span>
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 px-3">
          <button onClick={() => act(() => api.shield(!metrics?.shield), metrics?.shield ? 'Coupure du bouclier…' : 'Activation du bouclier…')} className={`whitespace-nowrap rounded-full border px-3 py-1 text-xs font-bold ${metrics?.shield ? 'border-ok/60 bg-ok/15 text-ok' : 'border-line text-mute'}`}>● Bouclier {metrics?.shield ? 'ON' : 'OFF'}</button>
          <button onClick={() => act(() => api.llm(!metrics?.llm.enabled), 'Changement du mode IA…')} title={metrics && !metrics.llm.configured ? 'Aucune clé LLM : fallbacks déterministes' : metrics?.llm.model}
            className={`whitespace-nowrap rounded-full border px-3 py-1 text-xs font-bold ${metrics?.llm.enabled ? 'border-ok/60 bg-ok/15 text-ok' : 'border-line text-mute'}`}>● IA {metrics?.llm.enabled ? 'ON' : 'OFF'}</button>
          {!online && <span className="rounded bg-med/20 px-2 py-1 text-xs font-bold text-med">API hors ligne</span>}
        </div>
        <button onClick={() => go('alertes')} title="Alertes niveau 3" className="relative grid w-[52px] place-items-center border-l border-black text-lg hover:bg-[#2E3137]">🔔
          {escalated > 0 && <span className="absolute right-2 top-2 rounded-full bg-hi px-1 text-[10px] font-black text-white">{escalated}</span>}</button>
        <div className="flex flex-col justify-center border-l border-black px-4 leading-tight">
          <span className="whitespace-nowrap text-[13px] font-bold">{user.name}</span>
          <button onClick={onLogout} className="text-left text-[11px] text-mute hover:text-ink">Se déconnecter</button>
        </div>
      </header>
      <div className="flex items-center gap-8 border-b border-line bg-[#1F2125] px-6 py-1.5 text-[12px]">
        {[['$ sauvés', `${Math.round(metrics?.savedUsd ?? 0).toLocaleString('fr-FR')} $`, 'text-ok'], ['$ sortis en cash', `${Math.round(metrics?.passedUsd ?? 0).toLocaleString('fr-FR')} $`, (metrics?.passedUsd ?? 0) > 0 ? 'text-hi2' : ''],
          ['Délai de détection', metrics?.detectionMs != null ? `${(metrics.detectionMs / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} s` : '–', ''],
          ['Comptes gelés', String(metrics?.frozenAccounts ?? 0), ''], ['Agents suspendus', String(metrics?.suspendedAgents ?? 0), ''], ['Incidents ouverts', String(openCount), openCount ? 'text-med' : '']].map(([l, v, c]) => (
          <span key={l} className="flex items-baseline gap-2"><span className="uppercase tracking-wider text-dim">{l}</span><b className={`text-[15px] ${c}`}>{v}</b></span>
        ))}
      </div>
      {error && <div className="bg-hi/20 px-5 py-1.5 text-sm text-hi2">{error}</div>}
      {view === 'surveillance' && (
        <XdrIncidents alerts={alerts} busyLabel={busyLabel} playbooks={playbooks} events={events} graph={graph} notes={notes} tick={tick} running={running} busy={busy}
          onRun={(v) => act(async () => {
            setRunning(true);
            const at = new Date().toISOString(); const title = v === 'BASE' ? 'Réseau de mules (équipe)' : 'Variante d’évasion (équipe)';
            setLastRun({ title, shield: !!metrics?.shield, at, done: false, passed: 0, stopped: 0, lines: [] });
            try {
              const r = await api.run(v, !!metrics?.shield);
              setLastRun({ title, at, done: true, shield: !!metrics?.shield, passed: r.missedAmount, stopped: r.stoppedAmount,
                lines: [{ ok: r.stoppedCashouts > 0, text: `${r.stoppedCashouts} retrait(s) arrêté(s), ${r.completedCashouts} payé(s)${r.proposedRuleId ? ` — règle ${r.proposedRuleId} proposée` : ''}` }] });
            } finally { setRunning(false); }
          }, `Attaque « ${v === 'BASE' ? 'Réseau de mules' : 'Variante d’évasion'} » en cours…`)}
          onAttack={(a, label) => act(async () => {
            setRunning(true);
            const at = new Date().toISOString();
            setLastRun({ title: label, shield: !!metrics?.shield, at, done: false, passed: 0, stopped: 0, lines: [] });
            try {
              const r = await api.attack(a, !!metrics?.shield);
              setLastRun({ title: r.label, at, done: true, shield: r.shield, passed: r.passedAmount, stopped: r.stoppedAmount,
                lines: r.attempts.map((x) => ({ ok: x.outcome === 'STOPPED', text: `${x.label} (${x.amount} $) : ${x.detail}` })) });
            } finally { setRunning(false); }
          }, `Attaque « ${label} » en cours…`)}
          lastRun={lastRun} onReset={() => act(async () => { await api.reset(); setLastRun(null); }, 'Remise à zéro de la base de test…')}
          onDecide={decide} onRollback={rollback} onResolve={(id) => act(() => api.resolveAlert(id), 'Clôture de l’incident…')} refresh={refresh}
          learned={learned} onActivateRule={(id) => act(() => api.activateRule(id))}
          onAnswer={(n, v) => act(() => (n.target === 'FIELD_AGENT' ? api.fieldAgentRespond(n.id, v) : api.customerRespond(n.id, v)))} />
      )}
      {view === 'alertes' && <EngineerAlerts alerts={alerts} playbooks={playbooks} sel={selAlert} setSel={setSelAlert} onDecide={decide} onRollback={rollback} onResolve={(id) => act(() => api.resolveAlert(id))} />}
      {view === 'politique' && <PolicyPage policies={policies} playbooks={playbooks} refresh={refresh} />}
      {view === 'profils' && <ProfilesPage tick={tick} />}
      {view === 'guardian' && <GuardianLab cooling={!!metrics?.cooling} shield={!!metrics?.shield} notes={notes} alerts={alerts} tick={tick} refresh={refresh}
        onCooling={() => act(() => api.cooling(!metrics?.cooling))} onAnswer={(n, v) => act(() => api.customerRespond(n.id, v))} />}
      {view === 'journal' && <ActionsJournal logs={logs} onRollback={rollback} />}
      <Copilot />
      <footer className="border-t border-line bg-bar px-5 py-1 text-[11px] text-dim">MOKENGELI — prototype de simulation pour le hackathon Rawbank. Données entièrement fictives. Ce n'est pas l'application illicocash.</footer>
    </div>
  );
}
