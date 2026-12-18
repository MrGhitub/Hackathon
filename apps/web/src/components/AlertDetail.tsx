import { useState } from 'react';
import type { Action, ActionLog, Alert } from '../api';
import { MODE, SevBadge, time, useNow } from './Severity';
import { IncidentReport } from './IncidentReport';

const title = (a: Alert) => a.entityType === 'DEVICE' ? `Appareil suspect : ${a.cluster[0]?.name ?? 'compte'}` : a.entityType === 'AGENT' ? `Agent ${a.entityId} : cash remis malgré l'alerte`
  : a.entityType === 'CLUSTER' ? 'Incident : une variante est passée'
  : a.entityType === 'GUARDIAN' ? (a.reasons.some((r) => r.ruleId === 'GARDIEN_PLAFOND') ? 'Compte vidé en petits montants (plafond 24 h)'
    : a.reasons.some((r) => r.ruleId === 'GARDIEN_REPUTATION') ? 'Bénéficiaire déjà signalé (réputation)' : 'Arnaque par téléphone (« Est-ce une arnaque ? »)')
  : a.cluster.length > 1 ? `Réseau de ${a.cluster.length} comptes` : `Opération inhabituelle${a.cluster[0] ? ` de ${a.cluster[0].name}` : ''}`;
export { title as alertTitle };

export function PendingRow({ x, onDecide }: { x: Action; onDecide: (ok: boolean) => void }) {
  const now = useNow();
  const left = x.autoAt ? Math.max(0, Math.round((new Date(x.autoAt).getTime() - now) / 1000)) : null;
  const target = x.args.code ?? (x.args.customerIds ? `${x.args.customerIds.length} comptes` : '') ;
  return (
    <div className={`rounded-md border px-3 py-2 ${x.level === 2 ? 'border-med/40 bg-med/5' : 'border-hi/40 bg-hi/5'}`}>
      <div className="flex items-center gap-2">
        <SevBadge level={x.level} />
        <span className="font-bold">{x.label}</span>
        <span className="text-xs text-mute">{target}</span>
        <span className="ml-auto flex gap-1.5">
          <button onClick={() => onDecide(true)} className="rounded bg-ok px-2.5 py-1 text-xs font-black text-black">{x.level === 2 ? 'Exécuter maintenant' : 'Valider'}</button>
          <button onClick={() => onDecide(false)} className="rounded bg-line px-2.5 py-1 text-xs font-bold">{x.level === 2 ? 'Empêcher' : 'Refuser'}</button>
        </span>
      </div>
      <div className="mt-1 flex items-center gap-2 text-[12px] text-dim">
        <span>{x.rationale}</span>
        {left !== null && (
          <span className="ml-auto font-mono font-bold text-med">{left > 0 ? `exécution automatique dans ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'exécution imminente…'}</span>
        )}
        {x.level === 3 && <span className="ml-auto font-bold text-hi2">attend un ingénieur</span>}
      </div>
    </div>
  );
}

export function LogRow({ l, onRollback }: { l: ActionLog; onRollback: (id: string, note: string) => void }) {
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  const undone = l.status === 'ROLLED_BACK';
  return (
    <li className={`rounded-md bg-panel2 px-3 py-2 ${undone ? 'opacity-60' : ''}`}>
      <div className="flex items-center gap-2 text-sm">
        <span className="w-[62px] shrink-0 font-mono text-[11px] text-dim">{time(l.createdAt)}</span>
        <span className={`shrink-0 text-[11px] font-black ${l.actor === 'HUMAN' ? 'text-med' : 'text-link'}`}>{l.actor === 'HUMAN' ? 'INGÉNIEUR' : 'IA BLEUE'}</span>
        <SevBadge level={l.level} />
        <span className={`min-w-0 flex-1 ${undone ? 'line-through' : ''}`}>{l.summary}</span>
        {l.playbookId && <span className="shrink-0 rounded bg-bg px-1.5 text-[11px] font-bold text-mute">{l.playbookId}</span>}
        <span className="shrink-0 text-[11px] text-dim">{MODE[l.mode]}</span>
        {undone ? <span className="shrink-0 rounded bg-ok/15 px-1.5 text-[11px] font-bold text-ok">annulée</span>
          : l.reversible ? <button onClick={() => setAsking(!asking)} className="shrink-0 rounded border border-hi/60 px-2 py-0.5 text-xs font-bold text-hi2 hover:bg-hi/15">↶ Annuler</button>
          : <span className="shrink-0 text-[11px] text-dim" title="Le message est déjà parti">non annulable</span>}
      </div>
      {asking && !undone && (
        <div className="mt-2 flex gap-2 pl-[70px]">
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Motif (facultatif) : ex. faux positif confirmé avec le client"
            className="min-w-0 flex-1 rounded border border-line bg-bg px-2 py-1 text-sm outline-none focus:border-link" />
          <button onClick={() => { onRollback(l.id, note); setAsking(false); }} className="rounded bg-hi px-3 py-1 text-xs font-black text-white">Confirmer l'annulation</button>
        </div>
      )}
      {undone && l.rollbackNote && <p className="mt-1 pl-[70px] text-[12px] text-mute">Motif : {l.rollbackNote}</p>}
    </li>
  );
}

export function AlertDetail({ a, playbookNames, onDecide, onRollback, onResolve }: {
  a: Alert; playbookNames: Record<string, string>;
  onDecide: (alertId: string, actionId: string, ok: boolean) => void; onRollback: (id: string, note: string) => void; onResolve: (id: string) => void;
}) {
  const pending = a.actions.filter((x) => x.status === 'PENDING').sort((x, y) => y.level - x.level);
  const decided = a.actions.filter((x) => x.status !== 'PENDING');
  const [report, setReport] = useState(false);
  return (
    <div className="space-y-4">
      {report && <IncidentReport alertId={a.id} onClose={() => setReport(false)} />}
      {a.escalated && a.status === 'OPEN' && (
        <div className="flex items-center gap-3 rounded-md border border-hi/60 bg-hi/15 px-4 py-2.5">
          <span className="text-lg">⚠</span>
          <div className="text-sm"><b className="text-hi2">Niveau 3 : alerte relayée aux ingénieurs d'astreinte.</b> L'IA a pris les mesures réversibles ; les actions lourdes attendent votre décision.</div>
        </div>
      )}
      <div className="flex items-start gap-3">
        <SevBadge level={a.severity} long />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-black leading-tight">{title(a)}</h2>
          <p className="text-xs text-dim">{new Date(a.createdAt).toLocaleString('fr-FR')} · score {a.score}/100 · {a.status === 'OPEN' ? 'ouverte' : 'traitée'}</p>
        </div>
        <button onClick={() => setReport(true)} className="rounded bg-brand px-3 py-1.5 text-xs font-black text-white">📄 Rapport d'incident</button>
        {a.status === 'OPEN' && <button onClick={() => onResolve(a.id)} className="rounded border border-line px-3 py-1.5 text-xs font-bold text-mute hover:bg-panel2">Clôturer</button>}
      </div>

      <div className="rounded-md bg-panel2 p-3 text-sm leading-relaxed">
        <span className="font-bold text-link">Agent Bleu : </span>
        {a.explanation ?? <span className="animate-pulse text-mute">enquête en cours…</span>}
      </div>

      <div className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <h4 className="mb-1 text-[11px] font-black uppercase tracking-wider text-dim">Règles déclenchées</h4>
          <div className="flex flex-wrap gap-1">{a.reasons.filter((r) => !r.ruleId.startsWith('PB-')).map((r) => <span key={r.ruleId} title={r.label} className="rounded bg-bg px-1.5 py-0.5 text-[11px] font-bold text-mute">{r.ruleId}{r.weight ? ` +${r.weight}` : ''}</span>)}</div>
        </div>
        <div>
          <h4 className="mb-1 text-[11px] font-black uppercase tracking-wider text-dim">Playbooks de la politique appliqués</h4>
          <div className="flex flex-wrap gap-1">
            {a.playbooks.length ? a.playbooks.map((p) => <span key={p} className="rounded bg-brand/20 px-1.5 py-0.5 text-[11px] font-bold text-link">{p} {playbookNames[p] ?? ''}</span>)
              : <span className="text-xs text-dim">aucun : l'IA propose, un ingénieur décide</span>}
          </div>
        </div>
      </div>
      {a.cluster.length > 1 && (
        <div className="text-sm">
          <h4 className="mb-1 text-[11px] font-black uppercase tracking-wider text-dim">Comptes concernés</h4>
          <div className="flex flex-wrap gap-1.5">{a.cluster.map((c) => <span key={c.id} className={`rounded px-2 py-0.5 text-xs font-bold ${c.status === 'FROZEN' ? 'bg-link/20 text-link' : 'bg-bg text-ink'}`}>{c.name}{c.status === 'FROZEN' ? ' · gelé' : ''}</span>)}</div>
        </div>
      )}

      <section>
        <h3 className="mb-2 text-xs font-black uppercase tracking-wider text-mute">Décisions en attente ({pending.length})</h3>
        {!pending.length && <p className="text-sm text-dim">Rien à décider.</p>}
        <div className="space-y-2">{pending.map((x) => <PendingRow key={x.id} x={x} onDecide={(ok) => onDecide(a.id, x.id, ok)} />)}</div>
        {!!decided.length && (
          <p className="mt-2 text-[12px] text-dim">Déjà décidé : {decided.map((x) => `${x.label} (${x.status === 'REJECTED' ? 'refusé' : x.decidedBy === 'AUTO' ? 'exécuté seul à l’échéance' : 'validé'})`).join(' · ')}</p>
        )}
      </section>

      <section>
        <h3 className="mb-2 text-xs font-black uppercase tracking-wider text-mute">Actions exécutées ({a.executed.length})</h3>
        <ol className="space-y-1.5">{[...a.executed].reverse().map((l) => <LogRow key={l.id} l={l} onRollback={onRollback} />)}</ol>
      </section>
    </div>
  );
}
