import { useEffect, useMemo, useState } from 'react';
import type { Alert, Playbook } from '../api';
import { AlertDetail, alertTitle } from '../components/AlertDetail';
import { SEV, SevBadge, time } from '../components/Severity';

type Filter = 'ALL' | 'OPEN' | 1 | 2 | 3;

export function EngineerAlerts({ alerts, playbooks, sel, setSel, onDecide, onRollback, onResolve }: {
  alerts: Alert[]; playbooks: Playbook[]; sel: string | null; setSel: (id: string | null) => void;
  onDecide: (alertId: string, actionId: string, ok: boolean) => void; onRollback: (id: string, note: string) => void; onResolve: (id: string) => void;
}) {
  const [filter, setFilter] = useState<Filter>('ALL');
  const names = useMemo(() => Object.fromEntries(playbooks.map((p) => [p.id, p.name])), [playbooks]);
  const shown = alerts.filter((a) => filter === 'ALL' || (filter === 'OPEN' ? a.status === 'OPEN' : a.severity === filter));
  const current = alerts.find((a) => a.id === sel) ?? shown[0];
  useEffect(() => { if (sel && alerts.length && !alerts.some((a) => a.id === sel)) setSel(null); }, [alerts, sel, setSel]);
  const count = (f: Filter) => alerts.filter((a) => f === 'ALL' || (f === 'OPEN' ? a.status === 'OPEN' : a.severity === f)).length;

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="flex w-[400px] shrink-0 flex-col border-r border-line bg-panel">
        <div className="grid grid-cols-3 gap-2 border-b border-line p-3">
          {[3, 2, 1].map((l) => (
            <div key={l} className="rounded-md bg-bg px-3 py-2">
              <div className="flex items-center justify-between"><SevBadge level={l} /><span className="text-xl font-black">{count(l as Filter)}</span></div>
              <div className="mt-1 text-[10px] leading-tight text-dim">{SEV[l].text}</div>
            </div>
          ))}
        </div>
        <div className="flex gap-1 border-b border-line px-3 py-2 text-xs">
          {(['ALL', 'OPEN', 3, 2, 1] as Filter[]).map((f) => (
            <button key={String(f)} onClick={() => setFilter(f)} className={`rounded px-2 py-1 font-bold ${filter === f ? 'bg-brand text-white' : 'text-mute hover:bg-panel2'}`}>
              {f === 'ALL' ? 'Toutes' : f === 'OPEN' ? 'Ouvertes' : `N${f}`} <span className="opacity-70">{count(f)}</span>
            </button>
          ))}
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {!shown.length && <li className="p-4 text-sm text-dim">Aucune alerte. Lancez un scénario (vue Surveillance, bouclier ON).</li>}
          {shown.map((a) => {
            const pend = a.actions.filter((x) => x.status === 'PENDING').length;
            const active = current?.id === a.id;
            return (
              <li key={a.id}>
                <button onClick={() => setSel(a.id)} className={`flex w-full items-start gap-3 border-b border-line2 px-3 py-2.5 text-left ${active ? 'bg-panel2' : 'hover:bg-panel2/60'}`}>
                  <SevBadge level={a.severity} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-bold">{alertTitle(a)}</div>
                    <div className="mt-0.5 flex gap-2 text-[11px] text-dim">
                      <span>{time(a.createdAt)}</span><span>score {a.score}</span>
                      {a.playbooks.length > 0 && <span>{a.playbooks.join(' ')}</span>}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    {a.escalated && a.status === 'OPEN' && <span className="rounded bg-hi px-1.5 text-[10px] font-black text-white">ESCALADÉE</span>}
                    {pend > 0 ? <span className="rounded bg-med/20 px-1.5 text-[10px] font-black text-med">{pend} à décider</span>
                      : <span className={`text-[10px] font-bold ${a.status === 'OPEN' ? 'text-mute' : 'text-ok'}`}>{a.status === 'OPEN' ? 'ouverte' : 'traitée'}</span>}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto p-5">
        {current ? <AlertDetail a={current} playbookNames={names} onDecide={onDecide} onRollback={onRollback} onResolve={onResolve} />
          : <p className="text-sm text-dim">Sélectionnez une alerte.</p>}
      </main>
    </div>
  );
}
