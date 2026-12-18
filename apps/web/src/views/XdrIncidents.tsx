import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { GraphEdge, GraphNode, MkEvent } from '@mokengeli/shared';
import { api, type Alert, type DefenseAttack, type Notification, type Playbook, type ProfileRow, type Rule } from '../api';
import { LogRow, PendingRow, alertTitle } from '../components/AlertDetail';
import { IncidentReport } from '../components/IncidentReport';
import { NetworkGraph } from '../components/NetworkGraph';
import { IllicoPhone } from '../components/IllicoPhone';


/** Console (vue Incidents) : liste d'incidents à gauche, enquête à droite, téléphone de démonstration. */

// Étapes d'une fraude par réseau de mules (équivalent des tactiques MITRE ATT&CK, adapté au mobile money)
const TACTICS: { id: string; label: string; rules: string[] }[] = [
  { id: 'open', label: 'Ouverture de comptes', rules: ['M3', 'APPAREIL', 'EMULATEUR'] },
  { id: 'takeover', label: 'Prise de contrôle', rules: ['M9'] },
  { id: 'collect', label: 'Collecte victimes', rules: ['M5', 'M8'] },
  { id: 'pass', label: 'Passage rapide', rules: ['M4'] },
  { id: 'network', label: 'Réseau lié', rules: ['M7'] },
  { id: 'scam', label: 'Arnaque victime', rules: ['GARDIEN_APPEL', 'GARDIEN_REPUTATION', 'GARDIEN_PLAFOND'] },
  { id: 'cash', label: 'Retrait cash', rules: ['M6', 'GARDIEN'] },
  { id: 'evasion', label: 'Contournement', rules: ['APPRENTISSAGE'] },
];
const tacticOf = (ruleId: string) => TACTICS.find((t) => t.rules.includes(ruleId) || (t.id === 'evasion' && ruleId.startsWith('L')));
const SEVX: Record<number, { l: string; name: string; cls: string; hex: string }> = {
  3: { l: 'H', name: 'Élevée', cls: 'bg-[#D93A3A] text-white', hex: '#D93A3A' },
  2: { l: 'M', name: 'Moyenne', cls: 'bg-[#E8A93B] text-black', hex: '#E8A93B' },
  1: { l: 'L', name: 'Faible', cls: 'bg-[#4D9BFF] text-black', hex: '#4D9BFF' },
};
const ago = (d: string) => {
  const m = Math.round((Date.now() - new Date(d).getTime()) / 60000);
  return m < 1 ? 'il y a quelques secondes' : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`;
};
const upd = (a: Alert) => a.updatedAt ?? a.createdAt;
const hms = (d: string) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const day = (d: string) => new Date(d).toDateString() === new Date().toDateString() ? '' : new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
const full = (d: string) => new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const statusOf = (a: Alert) => a.status !== 'OPEN' ? { t: 'Résolu', cls: 'text-mute' } : a.actions.some((x) => x.status === 'PENDING') ? { t: 'En cours', cls: 'text-med' } : { t: '✱ Nouveau', cls: 'text-ink' };
const owner = (a: Alert) => (a.escalated ? 'Ingénieurs d’astreinte' : a.executed.some((l) => l.actor === 'HUMAN') ? 'Ingénieur' : 'IA Bleue');
const entityKind = (a: Alert) => a.entityType === 'AGENT' ? 'Agent de terrain' : a.entityType === 'DEVICE' ? 'Appareil' : a.entityType === 'GUARDIAN' ? 'Gardien (protection du client)' : 'Comptes clients';
const entityLabel = (a: Alert) => a.entityType === 'AGENT' ? a.entityId : a.cluster[0]?.name ?? a.entityId;
const agentsOf = (a: Alert) => [...new Set([...(a.entityType === 'AGENT' ? [a.entityId] : []),
  ...[...a.actions, ...a.executed].map((x) => x.args?.code).filter(Boolean)])] as string[];
const sources = (a: Alert) => ({
  rules: a.reasons.filter((r) => /^(M|L)\d/.test(r.ruleId)).length,
  playbooks: a.playbooks.length,
  guardian: a.reasons.filter((r) => ['APPAREIL', 'EMULATEUR'].includes(r.ruleId) || r.ruleId.startsWith('GARDIEN')).length,
});

function Donut({ parts }: { parts: { v: number; color: string }[] }) {
  const total = parts.reduce((s, p) => s + p.v, 0) || 1; const R = 62, C = 2 * Math.PI * R; let off = 0;
  return (
    <svg viewBox="0 0 160 160" className="h-36 w-36">
      <circle cx="80" cy="80" r={R} fill="none" stroke="#2E3137" strokeWidth="12" />
      {parts.filter((p) => p.v).map((p, i) => { const len = (p.v / total) * C; const el = <circle key={i} cx="80" cy="80" r={R} fill="none" stroke={p.color} strokeWidth="12" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-off} transform="rotate(-90 80 80)" />; off += len; return el; })}
    </svg>
  );
}
function Card({ title, children, more }: { title: string; children: ReactNode; more?: () => void }) {
  return (
    <section className="flex min-h-0 flex-col rounded border border-line bg-[#202226]">
      <header className="flex items-center border-b border-line px-4 py-2.5"><h4 className="font-bold">{title}</h4>{more && <button onClick={more} className="ml-auto text-sm text-link hover:underline">Voir plus</button>}</header>
      <div className="max-h-[320px] min-h-[160px] flex-1 overflow-y-auto p-4">{children}</div>
    </section>
  );
}
function Stat({ icon, n, label }: { icon: string; n: number | string; label: string }) {
  return <div className="flex items-center gap-3"><span className="grid h-12 w-12 place-items-center rounded-full bg-[#2E3137] text-xl">{icon}</span><span className="text-2xl font-light">{n}</span><span className="text-mute">{label}</span></div>;
}

export type LastRun = { title: string; shield: boolean; at: string; done: boolean; passed: number; stopped: number; lines: { ok: boolean; text: string }[] };

function RunBanner({ r, found }: { r: LastRun; found: number }) {
  return (
    <div className="border-b border-line bg-[#1B1D21] px-6 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <b>{r.done ? 'Dernière attaque' : 'Attaque en cours'} : {r.title}</b>
        <span className="rounded bg-[#2E3137] px-1.5 font-mono text-xs" title={full(r.at)}>lancée à {hms(r.at)}</span>
        <span className={r.shield ? 'text-ok' : 'text-hi2'}>bouclier {r.shield ? 'ON' : 'OFF'}</span>
        {r.done ? <>
          <span>arrêté <b className="text-ok">{r.stopped.toLocaleString('fr-FR')} $</b></span>
          <span>passé <b className={r.passed ? 'text-hi2' : ''}>{r.passed.toLocaleString('fr-FR')} $</b></span>
          <span className="text-mute">{found ? `${found} incident(s) créé(s) ou mis à jour par cette attaque (marqués « cette attaque »)` : r.shield ? 'aucun incident ouvert par cette attaque' : 'bouclier coupé : rien n’a été détecté, aucun incident n’est créé'}</span>
        </> : <span className="animate-pulse text-med">les opérations s’affichent en direct dans le téléphone →</span>}
      </div>
      {!!r.lines.length && <ul className="mt-1 grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-x-6 text-xs text-mute">{r.lines.slice(0, 8).map((l, i) => <li key={i}><span className={l.ok ? 'text-ok' : 'text-hi2'}>{l.ok ? '■ arrêté' : '■ passé'}</span> {l.text}</li>)}</ul>}
    </div>
  );
}

type Tab = 'overview' | 'timeline' | 'graph' | 'artifacts' | 'exec';

const ATTACKS: { id: string; label: string; team: boolean }[] = [
  { id: 'BASE', label: 'Réseau de mules (scénario de l’équipe)', team: true },
  { id: 'EVASION', label: 'Variante d’évasion (scénario de l’équipe)', team: true },
  { id: 'DEVICE_FARM', label: 'Ferme de comptes sur un téléphone émulé', team: false },
  { id: 'SOCIAL_ENGINEERING', label: 'Faux agent Rawbank au téléphone', team: false },
  { id: 'COOLING_BYPASS', label: 'Vider un compte volé en petits montants', team: false },
  { id: 'MULE_REPUTATION', label: 'Mule déjà signalée, nouvelles victimes', team: false },
];

export function XdrIncidents({ busyLabel, alerts, playbooks, events, graph, notes, tick, running, busy, onRun, onAttack, lastRun, onReset, onDecide, onRollback, onResolve, onAnswer, refresh, learned, onActivateRule }: {
  busyLabel?: string; alerts: Alert[]; playbooks: Playbook[]; events: MkEvent[]; graph: { nodes: GraphNode[]; edges: GraphEdge[] }; notes: Notification[]; tick: number;
  running: boolean; busy: boolean; onRun: (v: 'BASE' | 'EVASION') => void; onReset: () => void;
  onAttack: (a: DefenseAttack, label: string) => void; lastRun: LastRun | null;
  onDecide: (alertId: string, actionId: string, ok: boolean) => void; onRollback: (id: string, note: string) => void; onResolve: (id: string) => void;
  onAnswer: (n: Notification, v: string) => void; refresh: () => void; learned: Rule[]; onActivateRule: (id: string) => void;
}) {
  const [sel, setSel] = useState<string | null>(null);
  const [atk, setAtk] = useState('BASE');
  const [tab, setTab] = useState<Tab>('overview');
  const [sort, setSort] = useState<'recent' | 'score'>('recent');
  const [star, setStar] = useState<Set<string>>(new Set());
  const [report, setReport] = useState(false);
  const [people, setPeople] = useState<ProfileRow[]>([]);
  useEffect(() => { api.profiles().then(setPeople).catch(() => {}); }, [tick]);
  const numbers = useMemo(() => new Map([...alerts].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((a, i) => [a.id, 2900 + i])), [alerts]);
  const list = useMemo(() => [...alerts].sort((a, b) => sort === 'score' ? b.score - a.score : upd(b).localeCompare(upd(a))), [alerts, sort]);
  const fromRun = (x: Alert) => !!lastRun && upd(x) >= lastRun.at;
  const found = alerts.filter(fromRun).length;
  // après chaque attaque, on se replace sur l'incident le plus récent
  useEffect(() => { if (lastRun) { setSel(null); setTab('overview'); } }, [lastRun?.at, lastRun?.done]);
  const a = alerts.find((x) => x.id === sel) ?? list[0];
  const pbName = useMemo(() => Object.fromEntries(playbooks.map((p) => [p.id, p.name])), [playbooks]);
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-[#1F2125] px-6 py-3">
        <h1 className="text-[26px] font-light">Incidents</h1>
        <span className="text-sm italic text-mute">{alerts.length} résultat(s)</span>
        <span className="ml-auto text-xs text-dim" title="Agent Rouge de l'équipe (scénarios de main) + attaques ajoutées qui visent nos défenses Bleu/Vert">Attaque Rouge :</span>
        <select value={atk} onChange={(e) => setAtk(e.target.value)} className="rounded border border-line bg-panel px-2 py-1.5 text-sm">
          <optgroup label="Agent Rouge de l’équipe">{ATTACKS.filter((x) => x.team).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</optgroup>
          <optgroup label="Attaques sur nos défenses (Bleu/Vert)">{ATTACKS.filter((x) => !x.team).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</optgroup>
        </select>
        <button disabled={running || busy} onClick={() => (atk === 'BASE' || atk === 'EVASION' ? onRun(atk) : onAttack(atk as DefenseAttack, ATTACKS.find((x) => x.id === atk)!.label))}
          className="rounded border border-line px-3 py-1.5 text-sm font-bold text-ink hover:bg-panel2 disabled:opacity-40">▶ Lancer</button>
        <button disabled={busy} onClick={onReset} className="rounded border border-line px-3 py-1.5 text-sm font-bold text-mute hover:bg-panel2">↺ Remettre à zéro</button>
        {(running || busyLabel) && <span className="animate-pulse text-sm font-bold text-hi2">● {busyLabel || 'attaque en cours'}</span>}
      </div>
      {lastRun && <RunBanner r={lastRun} found={found} />}
      {learned.filter((r) => !r.active).map((r) => (
        <div key={r.id} className="flex items-center gap-3 border-b border-violet/40 bg-violet/10 px-6 py-2 text-sm">
          <span className="rounded bg-violet px-1.5 text-xs font-black text-white">{r.id}</span>
          <span><b>Règle apprise par l’IA Bleue :</b> {r.readable}</span>
          {r.backtest && <span className="text-mute">rattrape {r.backtest.fraudCaught}/{r.backtest.fraudTotal} fraudes, {Math.round(r.backtest.falsePositiveRate * 100)} % de faux positifs</span>}
          <button onClick={() => onActivateRule(r.id)} className="ml-auto rounded bg-violet px-3 py-1 text-xs font-black text-white">Activer</button>
        </div>
      ))}
      <div className="flex min-h-0 flex-1">
        {/* liste des incidents */}
        <aside className="flex w-[340px] shrink-0 flex-col border-r border-line bg-[#1B1D21]">
          <div className="flex items-center gap-3 border-b border-line px-4 py-2.5 text-sm">
            <input type="checkbox" className="accent-brand" readOnly />
            <span className="text-mute">Trier :</span>
            <select value={sort} onChange={(e) => setSort(e.target.value as any)} className="bg-transparent italic outline-none">
              <option value="recent" className="bg-panel">Dernière mise à jour</option><option value="score" className="bg-panel">Score</option>
            </select>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {!list.length && <li className="p-5 text-sm text-dim">Aucun incident. Activez le bouclier puis lancez un scénario.</li>}
            {list.map((x) => {
              const sv = SEVX[x.severity] ?? SEVX[2]; const st = statusOf(x); const src = sources(x);
              return (
                <li key={`${x.id}-${upd(x)}`} onClick={() => { setSel(x.id); setTab('overview'); }}
                  className={`cursor-pointer border-b border-line px-4 py-3 ${fromRun(x) ? 'mk-flash border-l-2 border-l-brand' : ''} ${a?.id === x.id ? 'bg-[#2A2D32]' : 'hover:bg-[#232529]'}`}>
                  <div className="flex items-center gap-2 text-[11px] text-dim">
                    {fromRun(x) ? <span className="rounded bg-brand px-1.5 font-black not-italic text-white">cette attaque</span> : x.cluster.some((c) => c.id.startsWith('hist')) || x.entityId.startsWith('hist') ? <span className="rounded bg-[#2E3137] px-1.5">historique</span> : null}
                    <span className="ml-auto whitespace-nowrap" title={`Créé le ${full(x.createdAt)} · mis à jour le ${full(upd(x))}`}><span className="italic">{ago(upd(x))}</span> · <span className="font-mono">{day(upd(x))} {hms(upd(x))}</span></span>
                  </div>
                  <div className="flex items-center gap-2 text-[13px]">
                    <input type="checkbox" readOnly className="accent-brand" />
                    <button onClick={(e) => { e.stopPropagation(); const s = new Set(star); s.has(x.id) ? s.delete(x.id) : s.add(x.id); setStar(s); }} className={star.has(x.id) ? 'text-white' : 'text-dim'}>★</button>
                    <span className={`grid h-5 w-5 place-items-center rounded-sm text-[11px] font-black ${sv.cls}`}>{sv.l}</span>
                    <span className="font-bold">Score {x.score}</span>
                    <span className="truncate text-mute">👤 {owner(x)}</span>
                    <span className={`ml-auto shrink-0 rounded bg-[#2E3137] px-1.5 py-0.5 text-[11px] font-bold ${st.cls}`}>{st.t}</span>
                  </div>
                  <p className="mt-2 text-[13px] font-semibold leading-snug">ID {numbers.get(x.id)} « {alertTitle(x)} » détecté par {[src.rules && 'les règles', src.playbooks && 'la politique', src.guardian && 'Guardian'].filter(Boolean).join(', ') || 'l’IA Bleue'}{x.cluster.length > 1 ? ` sur ${x.cluster.length} comptes` : ''}</p>
                  <div className="mt-2.5 flex items-center gap-2 text-[13px] text-mute">
                    <span>{x.entityType === 'AGENT' ? '🏪' : '📱'}</span><span className="font-semibold text-ink">{entityLabel(x)}</span>
                    {x.cluster.length > 1 && <span className="text-link">+{x.cluster.length - 1}</span>}
                    <span className="ml-auto flex gap-1.5 text-link" title="Sources">{src.rules ? <span title="Règles">⚑</span> : null}{src.playbooks ? <span title="Politique">⛨</span> : null}{src.guardian ? <span title="Guardian">◉</span> : null}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </aside>

        {/* enquête */}
        {!a ? <div className="grid flex-1 place-items-center text-dim">Sélectionnez un incident.</div> : (() => {
          const sv = SEVX[a.severity] ?? SEVX[2]; const src = sources(a); const agents = agentsOf(a);
          const counts = TACTICS.map((t) => a.reasons.filter((r) => tacticOf(r.ruleId)?.id === t.id).length);
          const hi = a.reasons.filter((r) => r.weight >= 25).length, med = a.reasons.length - hi;
          const pending = a.actions.filter((x) => x.status === 'PENDING');
          const lastAction = [...a.executed].sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0];
          const openDays = Math.max(0, Math.round((Date.now() - new Date(a.createdAt).getTime()) / 86400000));
          const related = events.filter((e) => a.cluster.some((c) => e.summary.includes(c.name)) || agents.some((g) => e.summary.includes(g)) || (e.payload as any)?.alertId === a.id).slice(0, 80);
          return (
            <main className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-[#1B1D21]">
              {report && <IncidentReport alertId={a.id} onClose={() => setReport(false)} />}
              <div className="border-b border-line bg-[#24272C] px-6 pb-0 pt-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
                  <span className={`rounded-sm px-2 py-0.5 text-xs font-black ${sv.cls}`}>{sv.name} ▾</span>
                  <span className="text-lg">★</span>
                  <span className="text-mute">ID - {numbers.get(a.id)}</span><span className="text-dim">|</span><span className="italic text-dim">{entityKind(a)}</span>
                  <span className="ml-auto rounded border border-line px-2.5 py-1 text-xs">Score <b>{a.score}</b></span>
                  <span className="rounded-full border border-line px-3 py-1 text-xs">👤 {owner(a)}</span>
                  <span className="rounded-full border border-line px-3 py-1 text-xs">{statusOf(a).t.replace('✱ ', '')}</span>
                  <button onClick={() => setReport(true)} className="rounded-full bg-brand px-4 py-1.5 text-xs font-bold text-white">Rapport d’incident</button>
                  {a.status === 'OPEN' && <button onClick={() => onResolve(a.id)} className="rounded-full border border-line px-3 py-1.5 text-xs font-bold text-mute hover:bg-panel2">Clôturer</button>}
                </div>
                <p className="mt-2 text-[17px]">« {alertTitle(a)} » {a.reasons.length > 1 ? `avec ${a.reasons.length - 1} autre(s) signal(aux)` : ''} détecté par {[src.rules && 'les règles MOKENGELI', src.playbooks && `${src.playbooks} playbook(s)`, src.guardian && 'Guardian'].filter(Boolean).join(', ') || 'l’IA Bleue'}{a.cluster.length > 1 ? `, impliquant ${a.cluster.length} comptes` : ''}</p>
                <div className="mt-4 flex flex-wrap items-center gap-x-10 gap-y-3">
                  <div className="flex items-center gap-3">
                    <span className="grid h-16 w-16 place-items-center rounded-full border-[3px] text-center leading-none" style={{ borderColor: sv.hex }}><span><span className="text-xl">{a.reasons.length}</span><br /><span className="text-[9px] text-mute">Signaux</span></span></span>
                    <span className="text-mute">Sources : <span className="text-link">{src.rules ? '⚑ ' : ''}{src.playbooks ? '⛨ ' : ''}{src.guardian ? '◉' : ''}</span></span>
                  </div>
                  <Stat icon="📱" n={a.cluster.length || 1} label={a.cluster.length > 1 ? 'Comptes' : 'Compte'} />
                  <Stat icon="🏪" n={agents.length} label={agents.length > 1 ? 'Agents' : 'Agent'} />
                  <div className="ml-auto rounded bg-[#2E3137] px-4 py-2 text-xs"><b>{a.status === 'OPEN' ? `Ouvert depuis ${openDays ? `${openDays} j` : 'aujourd’hui'}` : 'Résolu'}</b> <span className="ml-2 italic text-dim">Créé le {full(a.createdAt)} · mis à jour {hms(upd(a))}</span></div>
                </div>
                <nav className="mt-4 flex flex-wrap gap-1">
                  {([['overview', 'Vue d’ensemble'], ['timeline', 'Chronologie'], ['graph', 'Graphe du réseau'], ['artifacts', 'Comptes et artefacts'], ['exec', `Exécutions (${a.executed.length + pending.length})`]] as [Tab, string][]).map(([id, l]) => (
                    <button key={id} onClick={() => setTab(id)} className={`relative px-4 py-3 text-[15px] ${tab === id ? 'text-link' : 'text-ink hover:text-link'}`}>{l}{tab === id && <span className="absolute inset-x-2 bottom-0 h-[3px] bg-brand" />}</button>
                  ))}
                </nav>
              </div>

              {tab === 'overview' && (
                <div className="space-y-4 p-5">
                  <div className="rounded border border-line bg-[#202226] px-4 py-3">
                    <p className="mb-2 text-sm text-mute">Incident par <b className="text-ink">étapes de fraude</b> <span className="italic">({counts.filter(Boolean).length} étapes, {a.reasons.length} signaux)</span></p>
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(76px,1fr))] gap-y-2">
                      {TACTICS.map((t, i) => (
                        <div key={t.id} className={`border-r border-line px-2 py-1 text-center ${counts[i] ? 'text-hi2' : 'text-mute'}`}>
                          <div className="text-sm">{counts[i]}</div><div className="text-[12px]">{t.label}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="rounded border border-line bg-[#202226] px-4 py-3">
                    <div className="mb-2 flex items-center"><h4 className="font-bold">Chronologie</h4><button onClick={() => setTab('timeline')} className="ml-auto text-sm text-link">Voir plus</button></div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
                      <span className="rounded-full border border-line px-3 py-1">◷ Créé le {full(a.createdAt)}</span><span className="h-px min-w-4 flex-1 bg-line" />
                      {lastAction && <><span className="rounded-full border border-line px-3 py-1">⚙ Dernière action {full(lastAction.createdAt)}</span><span className="h-px min-w-4 flex-1 bg-line" /></>}
                      {a.escalated && <><span className="rounded-full border border-hi/60 px-3 py-1 text-hi2">⚠ Escaladé aux ingénieurs</span><span className="h-px min-w-4 flex-1 bg-line" /></>}
                      <span className={`rounded-full border px-3 py-1 ${a.status === 'OPEN' ? 'border-line text-mute' : 'border-ok/60 text-ok'}`}>{a.status === 'OPEN' ? '○ Non résolu' : '✓ Résolu'}</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(210px,1fr))] gap-4">
                    <Card title="Signaux">
                      <p className="text-sm text-mute">Total <b className="text-ink">{a.reasons.length}</b></p>
                      <div className="flex justify-center py-2"><Donut parts={[{ v: hi, color: '#D93A3A' }, { v: med, color: '#E8A93B' }]} /></div>
                      <div className="space-y-1 text-sm">
                        <div className="flex items-center rounded bg-[#2E3137] px-2 py-1"><span className="mr-2 h-4 w-1 bg-[#E8A93B]" />Moyens<span className="ml-auto">{med}</span></div>
                        <div className="flex items-center rounded bg-[#2E3137] px-2 py-1"><span className="mr-2 h-4 w-1 bg-[#D93A3A]" />Forts<span className="ml-auto">{hi}</span></div>
                      </div>
                    </Card>
                    <Card title="Sources">
                      <p className="text-sm text-mute">Total <b className="text-ink">{[src.rules, src.playbooks, src.guardian].filter(Boolean).length}</b></p>
                      <div className="mt-3 grid grid-cols-3 gap-1 text-center text-[12px] text-link">
                        <div><div>⚑</div><div>Règles</div><div>{src.rules}</div></div>
                        <div><div>⛨</div><div>Politique</div><div>{src.playbooks}</div></div>
                        <div><div>◉</div><div>Guardian</div><div>{src.guardian}</div></div>
                      </div>
                      <ul className="mt-4 space-y-1 text-[12px] text-mute">
                        {a.reasons.slice(0, 6).map((r) => <li key={r.ruleId}><b className="text-ink">{r.ruleId}</b> {r.label}</li>)}
                        {a.playbooks.map((p) => <li key={p}><b className="text-link">{p}</b> {pbName[p] ?? ''}</li>)}
                      </ul>
                    </Card>
                    <Card title="Comptes" more={() => setTab('artifacts')}>
                      <p className="text-sm text-mute">Total <b className="text-ink">{a.cluster.length}</b></p>
                      <ul className="mt-2 divide-y divide-line">
                        {a.cluster.map((c) => { const p = byId.get(c.id); return (
                          <li key={c.id} className="flex items-center gap-2 py-2">
                            <span>📱</span><span className="min-w-0 flex-1 truncate text-link">{c.name}</span>
                            {p && <span className={`text-xs font-bold ${p.score >= 60 ? 'text-hi2' : p.score >= 30 ? 'text-med' : 'text-mute'}`}>{p.score}</span>}
                            {c.status === 'FROZEN' && <span className="rounded bg-link/20 px-1 text-[10px] font-bold text-link">gelé</span>}
                          </li>); })}
                      </ul>
                    </Card>
                    <Card title="Agents de terrain">
                      <p className="text-sm text-mute">Total <b className="text-ink">{agents.length}</b></p>
                      <ul className="mt-2 divide-y divide-line">{agents.map((g) => <li key={g} className="flex items-center gap-2 py-2"><span>🏪</span><span className="text-link">{g}</span></li>)}</ul>
                      {!agents.length && <p className="mt-6 text-center text-sm text-dim">Aucun agent impliqué.</p>}
                    </Card>
                  </div>
                  <div className="rounded border border-line bg-[#202226] p-4 text-sm leading-relaxed"><b className="text-link">Agent Bleu : </b>{a.explanation ?? <span className="animate-pulse text-mute">enquête en cours…</span>}</div>
                  {!!pending.length && <div className="space-y-2">{pending.map((x) => <PendingRow key={x.id} x={x} onDecide={(ok) => onDecide(a.id, x.id, ok)} />)}</div>}
                </div>
              )}
              {tab === 'timeline' && (
                <ol className="m-5 space-y-1 rounded border border-line bg-[#202226] p-4">
                  {!related.length && <li className="text-sm text-dim">Aucun événement lié en mémoire.</li>}
                  {related.map((e) => (
                    <li key={e.id} className="flex gap-3 border-b border-line2 py-1.5 text-sm last:border-0">
                      <span className="w-40 shrink-0 font-mono text-xs text-dim">{full(e.createdAt as any)}</span>
                      <span className={`w-20 shrink-0 font-bold ${e.actor === 'RED' ? 'text-hi2' : e.actor === 'BLUE' ? 'text-link' : e.actor === 'GUARDIAN' ? 'text-ok' : e.actor === 'HUMAN' ? 'text-med' : 'text-mute'}`}>{e.actor}</span>
                      <span>{e.summary}</span>
                    </li>
                  ))}
                </ol>
              )}
              {tab === 'graph' && <div className="m-5 h-[560px] rounded border border-line bg-bg"><NetworkGraph data={graph} /></div>}
              {tab === 'artifacts' && (
                <div className="m-5 rounded border border-line bg-[#202226]">
                  <h4 className="border-b border-line px-4 py-3 font-bold">Artefacts clés</h4>
                  <table className="w-full text-sm">
                    <thead className="text-left text-[11px] uppercase tracking-wider text-mute"><tr><th className="px-4 py-2">Nom</th><th>Description</th><th>Statut</th><th>Renseignement</th></tr></thead>
                    <tbody>
                      {a.cluster.map((c) => { const p = byId.get(c.id); const inAlerts = alerts.filter((x) => x.cluster.some((y) => y.id === c.id)).length; return (
                        <tr key={c.id} className="border-t border-line2">
                          <td className="px-4 py-2">{p && p.score >= 60 ? <span className="text-hi2">☠ </span> : null}{c.name} <span className="text-dim">({p?.phone ?? '…'})</span></td>
                          <td>Compte impliqué dans {inAlerts} incident(s)</td>
                          <td>{c.status === 'FROZEN' ? <span className="text-link">✓ Gelé</span> : 'Actif'}</td>
                          <td>Score <b className={p && p.score >= 60 ? 'text-hi2' : ''}>{p?.score ?? '–'}</b> <span className="ml-2 text-mute">{p?.signals.slice(0, 2).join(' · ')}</span></td>
                        </tr>); })}
                      {agents.map((g) => (
                        <tr key={g} className="border-t border-line2"><td className="px-4 py-2">🏪 {g}</td><td>Agent de terrain</td><td>{a.executed.some((l) => l.name === 'suspend_agent' && l.status === 'DONE') ? <span className="text-link">Suspendu</span> : 'Actif'}</td><td className="text-mute">{alerts.filter((x) => agentsOf(x).includes(g)).length} incident(s)</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {tab === 'exec' && (
                <div className="space-y-3 p-5">
                  {pending.map((x) => <PendingRow key={x.id} x={x} onDecide={(ok) => onDecide(a.id, x.id, ok)} />)}
                  <ol className="space-y-1.5">{[...a.executed].reverse().map((l) => <LogRow key={l.id} l={l} onRollback={onRollback} />)}</ol>
                  {!pending.length && !a.executed.length && <p className="text-sm text-dim">Aucune action pour cet incident.</p>}
                </div>
              )}
            </main>
          );
        })()}

        <aside className="w-[300px] shrink-0 overflow-y-auto border-l border-line bg-[#1F2125] pb-20 pt-4">
          <p className="mb-2 text-center text-[11px] font-black uppercase tracking-wider text-dim">Téléphone de démonstration</p>
          <IllicoPhone notes={notes} tick={tick} onAnswer={onAnswer} refresh={refresh} events={events} live={lastRun && !lastRun.done ? lastRun.at : lastRun?.at ?? null} />
        </aside>
      </div>
    </div>
  );
}
