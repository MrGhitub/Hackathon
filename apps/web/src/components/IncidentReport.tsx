import { useEffect, useState } from 'react';
import { api, saveBlob, type Report } from '../api';
import { Markdown } from './Markdown';

/** Fiche d'incident pour la conformité : rédigée par l'IA (ou sans IA), à télécharger en PDF ou en Markdown, ou à copier. */
export function IncidentReport({ alertId, onClose }: { alertId: string; onClose: () => void }) {
  const [r, setR] = useState<Report | null>(null);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => { api.report(alertId).then(setR).catch((e) => setErr(e.message)); }, [alertId]);
  const [pdf, setPdf] = useState(false);
  const download = () => { if (r) saveBlob(new Blob([r.markdown], { type: 'text/markdown;charset=utf-8' }), r.filename); };
  const downloadPdf = async () => {
    if (!r) return; setPdf(true);
    try { await api.reportPdf(alertId, r.filename.replace(/\.md$/, '.pdf')); } catch (e: any) { setErr(e.message); } finally { setPdf(false); }
  };
  const copy = async () => { if (r) { await navigator.clipboard.writeText(r.markdown).catch(() => {}); setCopied(true); setTimeout(() => setCopied(false), 1500); } };
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-6" onClick={onClose}>
      <div className="flex max-h-full w-[820px] max-w-full flex-col rounded-lg border border-line bg-panel shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
          <b>Rapport d'incident pour la conformité</b>
          {r && <span className={`rounded px-1.5 text-[11px] font-black ${r.mode === 'IA' ? 'bg-brand/25 text-link' : 'bg-panel2 text-mute'}`}>{r.mode === 'IA' ? 'rédigé par l’IA' : 'généré sans IA'}</span>}
          <span className="ml-auto" />
          <button disabled={!r} onClick={copy} className="rounded border border-line px-2.5 py-1 text-xs font-bold hover:bg-panel2">{copied ? 'Copié ✓' : 'Copier'}</button>
          <button disabled={!r || pdf} onClick={downloadPdf} className="rounded bg-brand px-2.5 py-1 text-xs font-black text-white disabled:opacity-50">{pdf ? 'PDF…' : '⬇ PDF'}</button>
          <button disabled={!r} onClick={download} className="rounded border border-brand px-2.5 py-1 text-xs font-black text-link">⬇ Markdown (.md)</button>
          <button onClick={onClose} className="rounded px-2 py-1 text-mute hover:text-ink">✕</button>
        </div>
        <div className="overflow-y-auto px-5 py-4">
          {err && <p className="text-hi2">{err}</p>}
          {!r && !err && <p className="animate-pulse text-mute">Rédaction du rapport…</p>}
          {r && <Markdown text={r.markdown} />}
        </div>
      </div>
    </div>
  );
}
