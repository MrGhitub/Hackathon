import { useEffect, useState } from 'react';

export const SEV = {
  1: { label: 'N1', name: 'Niveau 1', text: "L'IA agit seule (annulable)", cls: 'bg-link/20 text-link border-link/50' },
  2: { label: 'N2', name: 'Niveau 2', text: "L'IA agit seule si personne ne décide à temps", cls: 'bg-med/20 text-med border-med/50' },
  3: { label: 'N3', name: 'Niveau 3', text: 'Relayée aux ingénieurs : ils décident', cls: 'bg-hi/25 text-hi2 border-hi/60' },
} as Record<number, { label: string; name: string; text: string; cls: string }>;

export function SevBadge({ level, long }: { level: number; long?: boolean }) {
  const s = SEV[level] ?? SEV[2];
  return <span title={s.text} className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-black tracking-wide ${s.cls}`}>{long ? s.name : s.label}</span>;
}

/** Horloge qui avance chaque seconde (comptes à rebours du niveau 2). */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

export const MODE: Record<string, string> = { AUTO: 'automatique', AFTER_DELAY: 'après délai', APPROVED: 'validé ingénieur' };
export const fmt$ = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} $`;
export const time = (d: string) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
