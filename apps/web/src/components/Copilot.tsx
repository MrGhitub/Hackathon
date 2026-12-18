import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Markdown } from './Markdown';

const SUGGEST = ['Pourquoi Sarah est-elle bloquée ?', 'Pourquoi AG-007 est suspendu ?', 'Quelles alertes attendent un ingénieur ?', 'Résume la situation'];
type Msg = { who: 'me' | 'ai'; text: string; mode?: 'IA' | 'SANS_IA' };

/** Copilote ingénieur : répond à partir des données (alertes, actions, journal), lecture seule. */
export function Copilot() {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs, busy]);
  const ask = async (question: string) => {
    if (!question.trim() || busy) return;
    setMsgs((m) => [...m, { who: 'me', text: question }]); setQ(''); setBusy(true);
    try { const r = await api.copilot(question); setMsgs((m) => [...m, { who: 'ai', text: r.answer, mode: r.mode }]); }
    catch (e: any) { setMsgs((m) => [...m, { who: 'ai', text: `Erreur : ${e.message}` }]); }
    finally { setBusy(false); }
  };
  if (!open) return (
    <button onClick={() => setOpen(true)} className="fixed bottom-10 right-5 z-30 rounded-full bg-brand px-4 py-2.5 text-sm font-black text-white shadow-xl hover:brightness-110">💬 Copilote</button>
  );
  return (
    <div className="fixed bottom-10 right-5 z-30 flex h-[520px] w-[400px] flex-col rounded-lg border border-line bg-panel shadow-2xl">
      <div className="flex items-center border-b border-line px-3 py-2">
        <b className="text-sm">Copilote ingénieur</b><span className="ml-2 text-[11px] text-dim">répond à partir des données, sans rien modifier</span>
        <button onClick={() => setOpen(false)} className="ml-auto px-1 text-mute hover:text-ink">✕</button>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {!msgs.length && (
          <div className="space-y-1.5">
            <p className="text-xs text-dim">Exemples de questions :</p>
            {SUGGEST.map((s) => <button key={s} onClick={() => ask(s)} className="block w-full rounded border border-line px-2.5 py-1.5 text-left text-sm hover:bg-panel2">{s}</button>)}
          </div>
        )}
        {msgs.map((m, i) => m.who === 'me'
          ? <div key={i} className="ml-10 rounded-lg bg-brand/25 px-3 py-1.5 text-sm">{m.text}</div>
          : <div key={i} className="mr-4 rounded-lg bg-panel2 px-3 py-2">
              <Markdown text={m.text} />
              {m.mode && <p className="mt-1 text-[10px] font-bold text-dim">{m.mode === 'IA' ? 'réponse de l’IA' : 'réponse sans IA (données brutes)'}</p>}
            </div>)}
        {busy && <p className="animate-pulse text-xs text-mute">Le copilote consulte les données…</p>}
        <div ref={end} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); ask(q); }} className="flex gap-2 border-t border-line p-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ex. Pourquoi ce compte est bloqué ?" className="min-w-0 flex-1 rounded border border-line bg-bg px-2 py-1.5 text-sm outline-none focus:border-link" />
        <button disabled={busy} className="rounded bg-brand px-3 text-sm font-black text-white disabled:opacity-50">Envoyer</button>
      </form>
    </div>
  );
}
