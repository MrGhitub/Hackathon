import { useEffect, useMemo, useState } from 'react';
import type { MkEvent } from '@mokengeli/shared';
import { api, type Notification, type Profile, type ProfileRow, type TransferResult } from '../api';

/** Un seul téléphone de démonstration : on choisit qui le tient (client ou agent de terrain), et l'application fictive
 *  « illico (SIMULATION) » offre Accueil, Envoyer et Messages. Les alertes Guardian arrivent dans Messages. */
export interface Persona { id: string; label: string; kind: 'CUSTOMER' | 'FIELD_AGENT' }
const AGENTS: Persona[] = ['AG-007', 'AG-008', 'AG-009'].map((c) => ({ id: c, label: `Agent ${c}`, kind: 'FIELD_AGENT' }));
const STATUS_TXT: Record<TransferResult['status'], string> = {
  COMPLETED: 'Envoi effectué.', HELD: 'Envoi en vérification par la sécurité.', BLOCKED: 'Envoi refusé.',
  CAPPED: 'Nouveau bénéficiaire : envoi plafonné pendant 24 h.', CONFIRM_REQUIRED: 'Confirmation demandée : voir Messages.',
};
const money = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} $`;
// opérations visibles en direct sur le téléphone pendant une attaque
const LIVE: Record<string, { icon: string; label: string; cls: string }> = {
  ACCOUNT_CREATED: { icon: '＋', label: 'Ouverture de compte', cls: 'bg-neutral-100 text-neutral-700' },
  DEVICE_REBOUND: { icon: '⇄', label: 'Compte lié à un autre téléphone', cls: 'bg-amber-100 text-amber-800' },
  CASHIN_DONE: { icon: '↓', label: 'Dépôt', cls: 'bg-green-100 text-green-700' },
  TRANSFER_REQUESTED: { icon: '↗', label: 'Transfert', cls: 'bg-blue-100 text-blue-700' },
  CASHOUT_REQUESTED: { icon: '💵', label: 'Retrait chez un agent', cls: 'bg-violet-100 text-violet-700' },
  TX_COMPLETED: { icon: '✓', label: 'Opération payée', cls: 'bg-red-100 text-red-700' },
  TX_HELD: { icon: '⏸', label: 'Opération retenue', cls: 'bg-amber-100 text-amber-800' },
  TX_BLOCKED: { icon: '⛔', label: 'Opération bloquée', cls: 'bg-green-100 text-green-800' },
  TRANSFER_CAPPED: { icon: '⛔', label: 'Plafond 24 h', cls: 'bg-green-100 text-green-800' },
  SCAM_CHECK_SENT: { icon: '❓', label: '« Est-ce une arnaque ? »', cls: 'bg-amber-100 text-amber-800' },
  CUSTOMER_RESPONDED: { icon: '💬', label: 'Réponse du client', cls: 'bg-blue-100 text-blue-700' },
  DEVICE_FLAGGED: { icon: '📵', label: 'Appareil suspect', cls: 'bg-red-100 text-red-700' },
  CLUSTER_FROZEN: { icon: '❄', label: 'Comptes gelés', cls: 'bg-sky-100 text-sky-800' },
  AGENT_FLOAT_SUSPENDED: { icon: '🏪', label: 'Agent suspendu', cls: 'bg-sky-100 text-sky-800' },
};
const hms = (d: string) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const hm = (d: string) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

export function IllicoPhone({ notes, tick, onAnswer, refresh, initial = 'victim-papy', height = 560, events = [], live = null }: {
  notes: Notification[]; tick: number; onAnswer: (n: Notification, v: string) => void; refresh: () => void; initial?: string; height?: number;
  events?: MkEvent[]; live?: string | null;
}) {
  const [people, setPeople] = useState<ProfileRow[]>([]);
  const [who, setWho] = useState(initial);
  const [tab, setTab] = useState<'live' | 'home' | 'send' | 'msgs'>(events.length ? 'live' : 'msgs');
  // une attaque démarre : le téléphone passe sur le flux en direct
  useEffect(() => { if (live) setTab('live'); }, [live]);
  const feed = useMemo(() => events.filter((e) => LIVE[e.type] && (!live || String(e.createdAt) >= live)).slice(0, 60), [events, live]);
  const [me, setMe] = useState<Profile | null>(null);
  const [to, setTo] = useState(''); const [amount, setAmount] = useState(250); const [call, setCall] = useState(false);
  const [res, setRes] = useState<string>(''); const [busy, setBusy] = useState(false);
  useEffect(() => { api.profiles().then(setPeople).catch(() => {}); }, [tick]);
  const personas: Persona[] = useMemo(() => {
    const withMsgs = new Set(notes.filter((n) => n.target === 'CUSTOMER').map((n) => n.targetId));
    const pinned = ['victim-papy', 'cust-jonathan', 'cust-sarah'];
    const order = [...pinned, ...people.map((p) => p.id).filter((id) => !pinned.includes(id) && (withMsgs.has(id) || id.startsWith('cust-') || id.startsWith('victim-')))];
    const name = new Map(people.map((p) => [p.id, p.name]));
    return [...order.filter((id) => name.has(id)).map((id) => ({ id, label: name.get(id)!, kind: 'CUSTOMER' as const })), ...AGENTS];
  }, [people, notes]);
  const persona = personas.find((p) => p.id === who) ?? { id: who, label: who, kind: who.startsWith('AG-') ? 'FIELD_AGENT' : 'CUSTOMER' } as Persona;
  const isAgent = persona.kind === 'FIELD_AGENT';
  useEffect(() => { if (isAgent) { setMe(null); return; } api.profile(who).then(setMe).catch(() => setMe(null)); }, [who, tick, isAgent]);
  useEffect(() => { if (isAgent) setTab((t) => (t === 'live' ? t : 'msgs')); setRes(''); }, [who, isAgent]);
  const msgs = notes.filter((n) => n.target === persona.kind && n.targetId === who);
  const unread = msgs.filter((n) => n.choices.length && !n.answer).length;
  const badge = (id: string) => notes.filter((n) => n.targetId === id && n.choices.length && !n.answer).length;
  const payees = people.filter((p) => p.id !== who);

  const send = async () => {
    setBusy(true); setRes('');
    try {
      const r = await api.transfer({ fromCustomerId: who, toPhone: to || payees[0]?.phone, amount, callEndedMinutesAgo: call ? 3 : null });
      setRes(r.status === 'BLOCKED' && r.reason ? `Envoi refusé : ${r.reason}.` : r.status === 'CAPPED' ? `${STATUS_TXT.CAPPED} Encore possible : ${money(r.allowed ?? 0)}.` : STATUS_TXT[r.status]);
      if (r.status === 'CONFIRM_REQUIRED') setTab('msgs');
    } catch (e: any) { setRes(e.message); } finally { setBusy(false); refresh(); }
  };

  return (
    <div className="mx-auto flex w-[270px] flex-col overflow-hidden rounded-[38px] border-[10px] border-neutral-900 bg-white text-neutral-900 shadow-2xl ring-1 ring-white/10" style={{ height }}>
      <div className="relative bg-[#0B2A5B] px-4 pb-3 pt-1 text-white">
        <div className="mx-auto mb-1 h-4 w-24 rounded-b-2xl bg-neutral-900" />
        <div className="flex items-center justify-between text-[10px] opacity-80"><span>{new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span><span>📶 4G 🔋</span></div>
        <div className="mt-1 flex items-center gap-2">
          <span className="grid h-7 w-7 place-items-center rounded-full bg-white/15 text-[11px] font-black">{isAgent ? 'AG' : persona.label.slice(0, 1)}</span>
          <select value={who} onChange={(e) => setWho(e.target.value)} className="min-w-0 flex-1 truncate rounded bg-white/10 px-1.5 py-1 text-[12px] font-bold outline-none">
            {personas.map((p) => <option key={p.id} value={p.id} className="text-black">{p.label}{badge(p.id) ? ` (${badge(p.id)})` : ''}</option>)}
          </select>
        </div>
        <div className="mt-2 flex items-end justify-between">
          <div>
            <p className="text-[10px] uppercase tracking-wider opacity-70">{isAgent ? 'Terminal agent' : 'illico · SIMULATION'}</p>
            {!isAgent && <p className="text-xl font-black">{me ? money(me.balance) : '…'}</p>}
          </div>
          {me?.status === 'FROZEN' && <span className="rounded bg-red-500 px-1.5 py-0.5 text-[10px] font-black">COMPTE GELÉ</span>}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto bg-neutral-50 p-2.5 text-[13px]">
        {tab === 'live' && (
          <div className="space-y-1.5">
            <p className="flex items-center gap-1.5 px-1 text-[11px] font-bold uppercase text-neutral-500"><span className="h-2 w-2 animate-pulse rounded-full bg-red-600" />Opérations en direct {live ? `depuis ${hm(live)}` : ''}</p>
            {!feed.length && <p className="mt-8 text-center text-xs text-neutral-400">Lancez une attaque : les dépôts, transferts et retraits s’affichent ici au fil de l’eau.</p>}
            {feed.map((e) => { const k = LIVE[e.type]; const amt = (e.payload as any)?.amount; return (
              <div key={e.id} className="flex items-start gap-2 rounded-lg bg-white px-2 py-1.5 shadow-sm">
                <span className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] ${k.cls}`}>{k.icon}</span>
                <div className="min-w-0 flex-1">
                  <p className="flex justify-between gap-1 text-[10px] font-bold text-neutral-500"><span className="truncate">{k.label}{e.actor === 'RED' ? ' · fraudeur' : ''}</span><span className="shrink-0 font-mono">{hms(String(e.createdAt))}</span></p>
                  <p className="text-[11.5px] leading-snug">{e.summary}</p>
                </div>
                {typeof amt === 'number' && <span className="shrink-0 text-[11px] font-black">{money(amt)}</span>}
              </div>); })}
          </div>
        )}
        {tab === 'home' && !isAgent && (
          <div className="space-y-1.5">
            <p className="px-1 text-[11px] font-bold uppercase text-neutral-500">Dernières 24 h</p>
            {!me?.last24h.operations.length && <p className="mt-6 text-center text-xs text-neutral-400">Aucune opération aujourd’hui.</p>}
            {me?.last24h.operations.slice().reverse().slice(0, 12).map((o) => (
              <div key={o.id} className="flex items-center gap-2 rounded-lg bg-white px-2.5 py-1.5 shadow-sm">
                <span className={`grid h-6 w-6 place-items-center rounded-full text-[11px] ${o.direction === 'IN' ? 'bg-green-100 text-green-700' : 'bg-blue-100 text-blue-700'}`}>{o.direction === 'IN' ? '↓' : '↑'}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{o.type === 'CASHOUT' ? `Retrait ${o.agentCode}` : o.counterparty ?? 'Transfert'}</p>
                  <p className="text-[10px] text-neutral-500">{hm(o.at)} · {o.status === 'COMPLETED' ? 'effectué' : o.status === 'HELD' ? 'retenu' : o.status === 'BLOCKED' ? 'refusé' : 'en attente'}</p>
                </div>
                <span className={`font-bold ${o.direction === 'IN' ? 'text-green-700' : ''}`}>{o.direction === 'IN' ? '+' : '−'}{money(o.amount)}</span>
              </div>
            ))}
          </div>
        )}
        {tab === 'send' && !isAgent && (
          <div className="space-y-2.5 px-1">
            <label className="block"><span className="text-[11px] font-bold text-neutral-500">Bénéficiaire</span>
              <select value={to} onChange={(e) => setTo(e.target.value)} className="mt-0.5 w-full rounded-lg border border-neutral-300 bg-white px-2 py-1.5">
                {payees.map((p) => <option key={p.id} value={p.phone}>{p.name} · {p.phone}</option>)}
              </select></label>
            <label className="block"><span className="text-[11px] font-bold text-neutral-500">Montant ($)</span>
              <input type="number" min={1} value={amount} onChange={(e) => setAmount(+e.target.value)} className="mt-0.5 w-full rounded-lg border border-neutral-300 px-2 py-1.5" /></label>
            <label className="flex items-start gap-2 rounded-lg bg-amber-50 p-2 text-[12px]"><input type="checkbox" checked={call} onChange={(e) => setCall(e.target.checked)} className="mt-0.5" />
              <span>Simulation : je viens de raccrocher un appel (il y a 3 min)</span></label>
            <button disabled={busy} onClick={send} className="w-full rounded-xl bg-[#0B2A5B] py-2 font-black text-white disabled:opacity-50">Envoyer</button>
            {res && <p className="rounded-lg bg-white p-2 text-[12px] font-semibold shadow-sm">{res}</p>}
          </div>
        )}
        {tab === 'msgs' && (
          <div className="space-y-2">
            {!msgs.length && <p className="mt-10 text-center text-xs text-neutral-400">Aucun message.</p>}
            {msgs.map((m) => (
              <div key={m.id} className={`rounded-xl p-2.5 shadow-sm ${m.channel === 'SMS' ? 'bg-green-50' : 'bg-white'}`}>
                <p className="flex justify-between text-[10px] font-semibold text-neutral-500"><span>{m.channel === 'SMS' ? '✉ SMS' : m.title}</span><span>{hm(m.createdAt)}</span></p>
                <p className="leading-snug">{m.message}</p>
                {!!m.choices.length && !m.answer && (
                  <div className="mt-2 flex flex-col gap-1">
                    {m.choices.map((c) => <button key={c.value} onClick={() => onAnswer(m, c.value)} className={`rounded-lg py-1.5 text-xs font-bold text-white ${c.tone === 'good' ? 'bg-green-600' : 'bg-red-600'}`}>{c.label}</button>)}
                  </div>
                )}
                {m.answer && <p className="mt-1.5 text-[11px] font-bold text-blue-700">Réponse : {m.choices.find((c) => c.value === m.answer)?.label ?? m.answer}</p>}
              </div>
            ))}
          </div>
        )}
      </div>

      <nav className="grid grid-cols-4 border-t border-neutral-200 bg-white text-[11px] font-bold">
        {([['live', '📡', 'Direct'], ['home', '🏠', 'Accueil'], ['send', '↗', 'Envoyer'], ['msgs', '💬', 'Messages']] as const).map(([id, ic, label]) => (
          <button key={id} disabled={isAgent && (id === 'home' || id === 'send')} onClick={() => setTab(id)}
            className={`relative py-2 disabled:opacity-30 ${tab === id ? 'text-[#0B2A5B]' : 'text-neutral-400'}`}>
            <div className="text-base leading-none">{ic}</div>{label}
            {id === 'msgs' && unread > 0 && <span className="absolute right-3 top-1 rounded-full bg-red-600 px-1.5 text-[10px] text-white">{unread}</span>}
          </button>
        ))}
      </nav>
    </div>
  );
}
