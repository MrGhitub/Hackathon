import type { Alert } from '../api';
import { alertTitle, PendingRow } from './AlertDetail';
import { SevBadge } from './Severity';

export function AlertCard({ a, onDecide, onOpen }: { a: Alert; onDecide: (alertId: string, actionId: string, ok: boolean) => void; onOpen: () => void }) {
  const pending = a.actions.filter((x) => x.status === 'PENDING').sort((x, y) => y.level - x.level);
  const tone = a.severity >= 3 ? 'border-hi' : a.severity === 2 ? 'border-med' : 'border-link';
  const undoable = a.executed.filter((l) => l.reversible).length;
  return (
    <div className={`rounded-lg border-l-4 ${tone} bg-panel p-3`}>
      <div className="flex items-center gap-2">
        <SevBadge level={a.severity} />
        <span className="rounded bg-panel2 px-1.5 py-0.5 text-xs font-black">{a.score}</span>
        <span className="text-sm font-bold">{alertTitle(a)}</span>
        {a.escalated && a.status === 'OPEN' && <span className="rounded bg-hi px-1.5 text-[10px] font-black text-white">ESCALADÉE</span>}
        <span className="ml-auto text-[11px] text-dim">{new Date(a.createdAt).toLocaleTimeString('fr-FR')}</span>
        {a.status === 'RESOLVED' && <span className="rounded bg-ok/20 px-1.5 text-[11px] font-bold text-ok">traitée</span>}
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {a.reasons.filter((r) => !r.ruleId.startsWith('PB-')).map((r) => <span key={r.ruleId} title={r.label} className="rounded bg-panel2 px-1.5 py-0.5 text-[11px] font-bold text-mute">{r.ruleId}{r.weight ? ` +${r.weight}` : ''}</span>)}
        {a.playbooks.map((p) => <span key={p} className="rounded bg-brand/20 px-1.5 py-0.5 text-[11px] font-bold text-link">{p}</span>)}
      </div>
      {a.explanation ? (
        <p className="mt-2 text-sm leading-snug"><span className="font-bold text-link">🔵 Agent Bleu : </span>{a.explanation}</p>
      ) : <p className="mt-2 animate-pulse text-sm text-mute">🔵 L'agent Bleu analyse le réseau…</p>}
      {a.cluster.length > 1 && <p className="mt-1 text-xs text-dim">{a.cluster.map((c) => `${c.name}${c.status === 'FROZEN' ? ' ❄' : ''}`).join(' · ')}</p>}
      <div className="mt-2 space-y-1.5 text-sm">{pending.map((x) => <PendingRow key={x.id} x={x} onDecide={(ok) => onDecide(a.id, x.id, ok)} />)}</div>
      <button onClick={onOpen} className="mt-2 text-[12px] font-bold text-link hover:underline">
        {a.executed.length} action(s) de l'IA{undoable ? `, ${undoable} annulable(s)` : ''} → ouvrir dans la vue ingénieur
      </button>
    </div>
  );
}
