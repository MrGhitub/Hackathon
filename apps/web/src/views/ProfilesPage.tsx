import { useEffect, useState } from 'react';
import { api, type Profile, type ProfileRow } from '../api';
import { fmt$, time } from '../components/Severity';

const tone = (d: number) => (d >= 70 ? 'bg-hi2' : d >= 40 ? 'bg-med' : 'bg-ok');
const toneText = (d: number) => (d >= 70 ? 'text-hi2' : d >= 40 ? 'text-med' : 'text-ok');

function Bars({ data }: { data: number[] }) {
  const max = Math.max(1, ...data);
  return (
    <div className="flex h-24 items-end gap-[3px]">
      {data.map((v, i) => (
        <div key={i} title={`J-${data.length - 1 - i} : ${fmt$(v)}`} className={`flex-1 rounded-t-sm ${i === data.length - 1 ? 'bg-hi2' : 'bg-link/60'}`}
          style={{ height: `${Math.max(2, (v / max) * 100)}%` }} />
      ))}
    </div>
  );
}

function Detail({ id, tick }: { id: string; tick: number }) {
  const [p, setP] = useState<Profile | null>(null);
  useEffect(() => { api.profile(id).then(setP).catch(() => setP(null)); }, [id, tick]);
  if (!p) return <p className="text-sm text-dim">Chargement…</p>;
  const f = p.features;
  const cmp: [string, string, string, boolean][] = [
    ['Montant habituel', fmt$(p.habit.avgAmount), p.lastCashout ? fmt$(p.lastCashout.amount) : '—', f.amount_zscore >= 3],
    ['Reçu par jour', fmt$(p.habit.usualDailyInflow), fmt$(p.last24h.received), f.inflow_ratio_avg_24h >= 5],
    ['Expéditeurs', `${p.habit.knownSenders} connus`, `${p.last24h.senders} (${Math.round(f.new_counterparty_ratio_24h * 100)} % inconnus)`, f.new_counterparty_ratio_24h >= 0.8],
    ['Zones de retrait', p.habit.usualZones.join(', ') || '—', p.lastCashout ? `${p.lastCashout.agentCode}${f.new_zone ? ' (nouvelle zone)' : ''}` : '—', !!f.new_zone],
    ['Heures habituelles', p.habit.usualHours, f.unusual_hour ? 'inhabituelle' : 'normale', !!f.unusual_hour],
    ['Téléphone', 'le même', p.rebindHoursAgo != null ? `nouveau, il y a ${p.rebindHoursAgo} h` : 'le même', p.rebindHoursAgo != null && p.rebindHoursAgo < 48],
  ];
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-black">{p.name} {p.status === 'FROZEN' && <span className="ml-1 rounded bg-link/20 px-1.5 text-xs text-link">gelé</span>}</h2>
          <p className="text-xs text-dim">{p.phone} · compte de {p.ageDays} jours · {p.habit.operations90d} opérations sur 90 jours</p>
        </div>
        <div className="text-right">
          <div className={`text-4xl font-black ${toneText(p.deviation)}`}>{p.deviation}</div>
          <div className="text-[11px] uppercase tracking-wider text-dim">indice d'écart / 100</div>
        </div>
        <div className={`rounded-lg border px-4 py-2 text-right ${p.score >= 70 ? 'border-hi/60 bg-hi/10' : p.score >= 40 ? 'border-med/60 bg-med/10' : 'border-ok/50 bg-ok/10'}`}>
          <div className={`text-4xl font-black ${toneText(p.score)}`}>{p.score}</div>
          <div className="text-[11px] uppercase tracking-wider text-dim">score de risque · {p.band.toLowerCase()}</div>
        </div>
      </div>
      <div className="rounded-lg border border-line bg-panel p-3">
        <h4 className="mb-2 text-[11px] font-black uppercase tracking-wider text-dim">D'où vient le score</h4>
        <ul className="space-y-1.5 text-sm">
          {p.scoreParts.map((x) => (
            <li key={x.key} className="flex items-center gap-3">
              <span className={`w-12 text-right font-black ${x.points ? 'text-ink' : 'text-dim'}`}>+{x.points}</span>
              <div className="h-1.5 w-28 rounded bg-bg"><div className="h-1.5 rounded bg-link" style={{ width: `${Math.min(100, x.points * 1.6)}%` }} /></div>
              <span className="flex-1 text-mute">{x.label}</span>
              <span className="font-mono text-[11px] text-dim">{x.detail}</span>
            </li>
          ))}
        </ul>
        {!!p.lastTxReasons.length && (
          <div className="mt-2 flex flex-wrap gap-1 pl-[60px]">{p.lastTxReasons.map((r) => <span key={r.ruleId} title={r.label} className="rounded bg-bg px-1.5 py-0.5 text-[11px] font-bold text-mute">{r.ruleId}{r.weight ? ` +${r.weight}` : ''}</span>)}</div>
        )}
      </div>
      {!!p.signals.length && (
        <div className="flex flex-wrap gap-1.5">{p.signals.map((s) => <span key={s} className="rounded bg-hi/15 px-2 py-1 text-xs font-bold text-hi2">{s}</span>)}</div>
      )}
      <div className="grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-lg border border-line bg-panel p-3">
          <h4 className="mb-1 text-[11px] font-black uppercase tracking-wider text-dim">Appareils</h4>
          {!p.devices?.length && <p className="text-dim">Aucun appareil enregistré.</p>}
          {p.devices?.map((d) => (
            <div key={d.deviceId} className="flex items-center gap-2 py-0.5">
              <span className="font-mono text-[12px]">{d.deviceId}</span>
              {d.emulator && <span className="rounded bg-hi/15 px-1.5 text-[11px] font-bold text-hi2">émulateur</span>}
              {d.accounts.length > 1 && <span className="rounded bg-med/15 px-1.5 text-[11px] font-bold text-med" title={d.accounts.join(', ')}>partagé par {d.accounts.length} comptes</span>}
            </div>
          ))}
        </div>
        <div className="rounded-lg border border-line bg-panel p-3">
          <h4 className="mb-1 text-[11px] font-black uppercase tracking-wider text-dim">Réputation comme bénéficiaire</h4>
          {p.reputation && <>
            <span className={`text-xl font-black ${p.reputation.score >= 60 ? 'text-hi2' : p.reputation.score >= 30 ? 'text-med' : 'text-ok'}`}>{p.reputation.score}/100</span>
            <span className="ml-2 text-xs text-dim">{p.reputation.newSenders} nouvel(s) expéditeur(s) sur 24 h</span>
            {!!p.reputation.reasons.length && <p className="text-[12px] text-mute">{p.reputation.reasons.map((r) => `${r.label} (+${r.points})`).join(' · ')}</p>}
          </>}
        </div>
      </div>
      <div className="overflow-hidden rounded-lg border border-line">
        <table className="w-full text-sm">
          <thead className="bg-head text-left text-[11px] uppercase tracking-wider text-dim"><tr><th className="px-3 py-2">Mesure</th><th className="px-3 py-2">Habitude</th><th className="px-3 py-2">Dernières 24 h</th></tr></thead>
          <tbody>{cmp.map(([k, a, b, bad]) => (
            <tr key={k} className="border-t border-line2"><td className="px-3 py-2 text-mute">{k}</td><td className="px-3 py-2">{a}</td><td className={`px-3 py-2 font-bold ${bad ? 'text-hi2' : ''}`}>{b}</td></tr>
          ))}</tbody>
        </table>
      </div>
      <div>
        <h4 className="mb-2 text-[11px] font-black uppercase tracking-wider text-dim">Montant sorti par jour, 30 derniers jours</h4>
        <Bars data={p.daily} />
      </div>
      <div>
        <h4 className="mb-2 text-[11px] font-black uppercase tracking-wider text-dim">Opérations des dernières 24 h</h4>
        {!p.last24h.operations.length && <p className="text-sm text-dim">Aucune.</p>}
        <ul className="space-y-1">{p.last24h.operations.map((o) => (
          <li key={o.id} className="flex gap-3 rounded bg-panel2 px-3 py-1.5 text-sm">
            <span className="w-16 font-mono text-[11px] leading-5 text-dim">{time(o.at)}</span>
            <span className={`w-16 font-bold ${o.direction === 'IN' ? 'text-ok' : 'text-med'}`}>{o.direction === 'IN' ? 'reçu' : o.type === 'CASHOUT' ? 'retrait' : 'envoi'}</span>
            <span className="w-20 font-bold">{fmt$(o.amount)}</span>
            <span className="flex-1 text-mute">{o.type === 'CASHOUT' ? `${o.agentCode} · ${o.zone}` : o.counterparty}</span>
            <span className="text-[11px] text-dim">{o.status}</span>
          </li>
        ))}</ul>
      </div>
    </div>
  );
}

export function ProfilesPage({ tick }: { tick: number }) {
  const [rows, setRows] = useState<ProfileRow[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => { api.profiles().then(setRows).catch(() => undefined); }, [tick]);
  const current = sel ?? rows[0]?.id;
  return (
    <div className="flex min-h-0 flex-1">
      <aside className="w-[360px] shrink-0 overflow-y-auto border-r border-line bg-panel">
        <p className="border-b border-line px-3 py-2 text-[12px] leading-snug text-dim">Score de risque de chaque compte (règles + écart à son habitude + réseau + Gardien). Les plus risqués en haut.</p>
        <ul>{rows.map((r) => (
          <li key={r.id}>
            <button onClick={() => setSel(r.id)} className={`flex w-full items-center gap-3 border-b border-line2 px-3 py-2 text-left ${current === r.id ? 'bg-panel2' : 'hover:bg-panel2/60'}`}>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-bold">{r.name}{r.status === 'FROZEN' ? ' · gelé' : ''}</div>
                <div className="truncate text-[11px] text-dim">{r.signals[0] ?? 'conforme à son habitude'}</div>
              </div>
              <div className="w-24">
                <div className="h-1.5 rounded bg-bg"><div className={`h-1.5 rounded ${tone(r.score)}`} style={{ width: `${r.score}%` }} /></div>
                <div className={`mt-0.5 text-right text-xs font-black ${toneText(r.score)}`}>{r.score} <span className="font-bold text-dim">· écart {r.deviation}</span></div>
              </div>
            </button>
          </li>
        ))}</ul>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto p-5">{current ? <Detail id={current} tick={tick} /> : <p className="text-sm text-dim">Aucun compte.</p>}</main>
    </div>
  );
}
