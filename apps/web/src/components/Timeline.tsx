import { useState } from 'react';
import type { MkEvent } from '@mokengeli/shared';

const COLOR: Record<string, string> = { RED: 'text-hi2', BLUE: 'text-link', GUARDIAN: 'text-ok', HUMAN: 'text-med', SYSTEM: 'text-mute' };
const NAME: Record<string, string> = { RED: 'Rouge', BLUE: 'Bleu', GUARDIAN: 'Gardien', HUMAN: 'Humain', SYSTEM: 'Système' };

export function Timeline({ events }: { events: MkEvent[] }) {
  const [open, setOpen] = useState(true);
  const shown = events.filter((e) => !['TRANSFER_REQUESTED', 'ACCOUNT_CREATED'].includes(e.type) || e.actor !== 'SYSTEM').slice(0, 60);
  return (
    <div className="rounded-lg border border-line bg-panel">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center px-3 py-2 text-xs font-black uppercase tracking-wider text-mute">
        Chronologie <span className="ml-2 font-normal normal-case">({events.length})</span><span className="ml-auto">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <ol className="max-h-[220px] space-y-0.5 overflow-y-auto px-3 pb-2">
          {shown.map((e) => (
            <li key={e.id} className="flex gap-2 text-[13px]">
              <span className="w-16 shrink-0 font-mono text-[11px] leading-5 text-dim">{new Date(e.createdAt).toLocaleTimeString('fr-FR')}</span>
              <span className={`w-14 shrink-0 font-bold ${COLOR[e.actor]}`}>{NAME[e.actor]}</span>
              <span className="text-ink">{e.summary}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
