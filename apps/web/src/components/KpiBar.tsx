import type { Metrics } from '../api';

const fmt = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} $`;

function Toggle({ label, on, onClick, warn }: { label: string; on: boolean; onClick: () => void; warn?: string }) {
  return (
    <button onClick={onClick} title={warn} className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-bold ${on ? 'border-ok/60 bg-ok/15 text-ok' : 'border-line bg-panel text-mute'}`}>
      <span className={`h-2.5 w-2.5 rounded-full ${on ? 'bg-ok shadow-[0_0_8px] shadow-ok' : 'bg-dim'}`} />
      {label} {on ? 'ON' : 'OFF'}
    </button>
  );
}

function Kpi({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex flex-col items-end leading-tight">
      <span className={`text-2xl font-black ${tone ?? 'text-ink'}`}>{value}</span>
      <span className="text-[11px] uppercase tracking-wider text-dim">{label}</span>
    </div>
  );
}

export function KpiBar({ m, online, onShield, onLlm }: { m: Metrics | null; online: boolean; onShield: () => void; onLlm: () => void }) {
  return (
    <header className="flex items-center gap-5 border-b border-line bg-bar px-5 py-3">
      <div className="flex items-center gap-3">
        <svg width="30" height="34" viewBox="0 0 30 34" aria-hidden><path d="M15 1 28 6v10c0 8-5.6 14.4-13 17C7.6 30.4 2 24 2 16V6z" fill="#2F7BF5" /><path d="m9 17 4 4 8-9" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <div className="leading-tight">
          <div className="text-xl font-black tracking-wide">MOKENGELI</div>
          <div className="text-[11px] text-mute">Bouclier agentique contre les réseaux de mules</div>
        </div>
        <span className="ml-2 rounded bg-hi px-2 py-0.5 text-xs font-black tracking-widest text-white">SIMULATION</span>
        {m?.database && <span title={`Base ${m.database.engine}`} className={`rounded border px-2 py-0.5 text-xs font-black ${m.database.label === 'TEST' ? 'border-med/60 text-med' : 'border-ok/60 text-ok'}`}>BASE {m.database.label}</span>}
      </div>
      <div className="flex items-center gap-2">
        <Toggle label="Bouclier" on={!!m?.shield} onClick={onShield} />
        <Toggle label="LLM" on={!!m?.llm.enabled} onClick={onLlm} warn={m && !m.llm.configured ? 'Aucune clé LLM : les agents utilisent leurs fallbacks déterministes' : m?.llm.model} />
        {!online && <span className="rounded bg-med/20 px-2 py-1 text-xs font-bold text-med">API hors ligne : lancez « npm run dev:api »</span>}
      </div>
      <div className="ml-auto flex items-center gap-8">
        <Kpi label="$ sauvés" value={fmt(m?.savedUsd ?? 0)} tone="text-ok" />
        <Kpi label="$ sortis en cash" value={fmt(m?.passedUsd ?? 0)} tone={(m?.passedUsd ?? 0) > 0 ? 'text-hi2' : 'text-ink'} />
        <Kpi label="Délai de détection" value={m?.detectionMs != null ? `${(m.detectionMs / 1000).toLocaleString('fr-FR', { maximumFractionDigits: m.detectionMs < 1000 ? 2 : 1 })} s` : '–'} />
        <Kpi label="Comptes gelés" value={String(m?.frozenAccounts ?? 0)} />
        <Kpi label="Agents suspendus" value={String(m?.suspendedAgents ?? 0)} />
      </div>
    </header>
  );
}
