import type { MkEvent } from '@mokengeli/shared';

export function RedPanel({ events, running, busy, onRun, onReset }: {
  events: MkEvent[]; running: boolean; busy: boolean; onRun: (v: 'BASE' | 'EVASION') => void; onReset: () => void;
}) {
  const red = events.filter((e) => e.actor === 'RED').slice(0, 14);
  const btn = 'w-full rounded-md px-3 py-2.5 text-left text-sm font-bold disabled:opacity-40';
  return (
    <aside className="flex w-[270px] shrink-0 flex-col gap-3 border-r border-line bg-panel p-4">
      <h2 className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-hi2"><span className="h-2.5 w-2.5 rounded-full bg-hi2" /> Agent Rouge</h2>
      <p className="text-xs text-mute">Monte un réseau de mules dans le bac à sable, puis invente une variante pour contourner la défense.</p>
      <button disabled={running || busy} onClick={() => onRun('BASE')} className={`${btn} bg-hi text-white hover:bg-hi2`}>▶ Scénario de base<br /><span className="text-xs font-normal opacity-80">3 mules + 2 comptes prêtés → AG-007</span></button>
      <button disabled={running || busy} onClick={() => onRun('EVASION')} className={`${btn} bg-violet text-white hover:opacity-90`}>▶ Variante d'évasion<br /><span className="text-xs font-normal opacity-80">1 victime par mule, 3 agents voisins</span></button>
      <button disabled={busy} onClick={onReset} className={`${btn} border border-line bg-panel2 text-ink hover:bg-line`}>↺ Remettre à zéro</button>
      {running && <div className="animate-pulse rounded bg-hi/15 px-2 py-1 text-xs font-bold text-hi2">Attaque en cours…</div>}
      <div className="mt-1 min-h-0 flex-1 overflow-y-auto">
        <ol className="space-y-1.5">
          {red.map((e) => (
            <li key={e.id} className={`text-xs ${e.type === 'SCENARIO_PHASE' || e.type === 'SCENARIO_STARTED' ? 'font-bold text-ink' : 'text-mute'}`}>{e.summary}</li>
          ))}
        </ol>
      </div>
    </aside>
  );
}
