import type { Rule } from '../api';

export function RuleProposalCard({ r, onActivate }: { r: Rule; onActivate: (id: string) => void }) {
  const bt = r.backtest;
  return (
    <div className={`rounded-lg border ${r.active ? 'border-ok/50' : 'border-violet'} bg-panel p-3`}>
      <div className="flex items-center gap-2">
        <span className="rounded bg-violet px-1.5 py-0.5 text-xs font-black text-white">{r.id}</span>
        <span className="text-sm font-bold">Règle apprise · +{r.weight}</span>
        {r.active ? <span className="ml-auto rounded bg-ok/20 px-2 py-0.5 text-xs font-black text-ok">ACTIVE</span>
          : <button onClick={() => onActivate(r.id)} className="ml-auto rounded bg-violet px-3 py-1 text-xs font-black text-white">Activer</button>}
      </div>
      <p className="mt-1.5 text-sm">{r.label}</p>
      <p className="mt-1 font-mono text-[11px] text-mute">{r.readable}</p>
      {bt && <p className="mt-1.5 text-sm font-bold text-ok">Backtest : attrape {bt.fraudCaught}/{bt.fraudTotal} fraudes, {(bt.falsePositiveRate * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} % de faux positifs <span className="font-normal text-dim">({bt.normalTotal} opérations normales)</span></p>}
    </div>
  );
}
