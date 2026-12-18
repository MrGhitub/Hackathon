import { useRef, useState } from 'react';
import { api, type Playbook, type Policy, type UploadResult } from '../api';
import { SEV, SevBadge } from '../components/Severity';

const ACTION: Record<string, string> = {
  hold_transactions: 'Mettre en attente', warn_field_agent: "Prévenir l'agent", notify_victims: 'Prévenir les victimes',
  ask_account_holders: 'Interroger le titulaire', freeze_account: 'Geler le compte', freeze_cluster: 'Geler le groupe', suspend_agent_float: 'Suspendre le float',
};
const HEAVY = ['freeze_account', 'freeze_cluster', 'suspend_agent_float'];
const STATUS: Record<string, { t: string; c: string }> = {
  ACTIVE: { t: 'Actif', c: 'bg-ok/15 text-ok' }, PROPOSED: { t: 'À relire', c: 'bg-med/20 text-med' }, DISABLED: { t: 'Désactivé', c: 'bg-line text-dim' },
};

function Upload({ onDone }: { onDone: (r: UploadResult) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const send = async () => {
    setBusy(true); setErr('');
    try { onDone(await api.uploadPolicy({ file: file ?? undefined, text, name })); setFile(null); setText(''); setName(''); if (input.current) input.current.value = ''; }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="rounded-lg border border-line bg-panel p-4">
      <h3 className="text-sm font-black">Importer une politique de sécurité</h3>
      <p className="mt-1 text-[12px] leading-snug text-dim">L'IA lit le document et le traduit en playbooks (conditions, niveau, actions). Sans IA, un traducteur à règles prend le relais. Rien n'est actif avant votre relecture.</p>
      <label className="mt-3 flex cursor-pointer flex-col items-center justify-center rounded-md border-2 border-dashed border-line px-3 py-5 text-center hover:border-link"
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) setFile(f); }}>
        <span className="text-2xl">📄</span>
        <span className="mt-1 text-sm font-bold">{file ? file.name : 'Déposez un PDF, TXT ou MD'}</span>
        <span className="text-[11px] text-dim">{file ? `${Math.round(file.size / 1024)} Ko` : 'ou cliquez pour choisir'}</span>
        <input ref={input} type="file" accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      <div className="my-2 text-center text-[11px] text-dim">ou</div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} disabled={!!file}
        placeholder="Collez le texte : « 3. Montant inhabituel. Si un retrait est à au moins 4 écarts-types de l'habitude du compte… : niveau 2. Mettre en attente… »"
        className="w-full resize-y rounded border border-line bg-bg px-2 py-1.5 text-sm outline-none focus:border-link disabled:opacity-40" />
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom de la politique (facultatif)"
        className="mt-2 w-full rounded border border-line bg-bg px-2 py-1.5 text-sm outline-none focus:border-link" />
      {err && <p className="mt-2 text-sm text-hi2">{err}</p>}
      <button disabled={busy || (!file && text.trim().length < 30)} onClick={send}
        className="mt-3 w-full rounded bg-brand py-2 text-sm font-black text-white disabled:opacity-40">{busy ? 'Traduction en cours…' : 'Traduire en playbooks'}</button>
    </div>
  );
}

function PlaybookCard({ p, onStatus, onSeverity }: { p: Playbook; onStatus: (on: boolean) => void; onSeverity: (s: number) => void }) {
  const [open, setOpen] = useState(false);
  const st = STATUS[p.status];
  return (
    <div className={`rounded-lg border bg-panel p-3 ${p.status === 'PROPOSED' ? 'border-med/50' : 'border-line'} ${p.status === 'DISABLED' ? 'opacity-60' : ''}`}>
      <div className="flex items-center gap-2">
        <span className="font-mono text-xs font-bold text-mute">{p.id}</span>
        <span className="font-bold">{p.name}</span>
        <span className={`rounded px-1.5 py-0.5 text-[11px] font-black ${st.c}`}>{st.t}</span>
        <div className="ml-auto flex items-center gap-1">
          {[1, 2, 3].map((l) => (
            <button key={l} onClick={() => onSeverity(l)} title={SEV[l].text}
              className={`rounded border px-1.5 py-0.5 text-[11px] font-black ${p.severity === l ? SEV[l].cls : 'border-line text-dim hover:text-ink'}`}>N{l}</button>
          ))}
          {p.status === 'ACTIVE'
            ? <button onClick={() => onStatus(false)} className="ml-2 rounded border border-line px-2.5 py-1 text-xs font-bold text-mute hover:bg-panel2">Désactiver</button>
            : <button onClick={() => onStatus(true)} className="ml-2 rounded bg-ok px-2.5 py-1 text-xs font-black text-black">Activer</button>}
        </div>
      </div>
      <div className="mt-2 text-sm"><span className="text-dim">SI </span>{p.readable}</div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1 text-sm">
        <span className="text-dim">ALORS </span>
        {p.actions.map((a) => (
          <span key={a} className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${HEAVY.includes(a) ? 'bg-hi/15 text-hi2' : 'bg-bg text-mute'}`}>{ACTION[a] ?? a}{HEAVY.includes(a) ? ` · ${p.severity === 1 ? 'auto' : p.severity === 2 ? 'auto après délai' : 'ingénieur'}` : ''}</span>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-3 text-[11px] text-dim">
        {p.backtest && <span title="Testé sur l'historique des retraits">Historique : {p.backtest.fraudCaught}/{p.backtest.fraudTotal} fraudes · {(p.backtest.falsePositiveRate * 100).toFixed(1)} % de faux positifs sur {p.backtest.normalTotal} opérations normales</span>}
        {p.excerpt && <button onClick={() => setOpen(!open)} className="ml-auto font-bold text-link">{open ? 'Masquer la source' : 'Voir la source'}</button>}
      </div>
      {open && p.excerpt && <blockquote className="mt-2 border-l-2 border-link/50 pl-2 text-[12px] italic text-mute">{p.excerpt}</blockquote>}
    </div>
  );
}

export function PolicyPage({ policies, playbooks, refresh }: { policies: Policy[]; playbooks: Playbook[]; refresh: () => void }) {
  const [result, setResult] = useState<UploadResult | null>(null);
  const [err, setErr] = useState('');
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => { setErr(''); try { await fn(); } catch (e: any) { setErr(e.message); } finally { refresh(); } };
  const groups = policies.map((pol) => ({ pol, pbs: playbooks.filter((p) => p.policyId === pol.id) }));
  const orphans = playbooks.filter((p) => !policies.some((x) => x.id === p.policyId));

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="w-[360px] shrink-0 space-y-4 overflow-y-auto border-r border-line bg-bg p-4">
        <Upload onDone={(r) => { setResult(r); refresh(); }} />
        {result && (
          <div className="rounded-lg border border-link/40 bg-link/10 p-3 text-sm">
            <b>{result.playbooks.length} playbook(s) proposé(s)</b> {result.mode === 'LLM' ? "par l'IA" : 'par le traducteur sans IA'}.
            {result.note && <p className="mt-1 text-[12px] text-mute">{result.note}</p>}
            {!!result.skipped.length && (
              <ul className="mt-2 space-y-1 text-[12px] text-mute">
                {result.skipped.map((s, i) => <li key={i}>• <i>{s.section.slice(0, 70)}{s.section.length > 70 ? '…' : ''}</i> : {s.reason}</li>)}
              </ul>
            )}
          </div>
        )}
        <div className="rounded-lg border border-line bg-panel p-3">
          <h4 className="text-xs font-black uppercase tracking-wider text-mute">Niveaux de gravité</h4>
          <ul className="mt-2 space-y-2 text-[12px] leading-snug">
            {[1, 2, 3].map((l) => <li key={l} className="flex gap-2"><SevBadge level={l} /><span>{SEV[l].text}</span></li>)}
            <li className="text-dim">Mettre en attente et prévenir sont toujours faits tout de suite : ce sont des mesures réversibles. Chaque action peut être annulée depuis la vue Alertes ou le Journal.</li>
          </ul>
        </div>
      </aside>
      <main className="min-w-0 flex-1 space-y-6 overflow-y-auto p-5">
        {err && <p className="rounded bg-hi/15 px-3 py-2 text-sm text-hi2">{err}</p>}
        {groups.map(({ pol, pbs }) => {
          const proposed = pbs.filter((p) => p.status === 'PROPOSED').length;
          return (
            <section key={pol.id}>
              <div className="mb-2 flex items-center gap-3">
                <h2 className="text-base font-black">{pol.name}</h2>
                <span className="rounded bg-panel2 px-1.5 py-0.5 text-[11px] font-bold text-mute">{pol.mode === 'SEED' ? 'politique par défaut' : pol.mode === 'LLM' ? "traduite par l'IA" : 'traduite sans IA'}</span>
                <span className="text-[11px] text-dim">{pol.filename ?? ''} · {new Date(pol.createdAt).toLocaleString('fr-FR')}</span>
                <span className="ml-auto flex items-center gap-2">
                  {proposed > 0 && <button onClick={() => run(() => api.activateAll(pol.id))} className="rounded bg-ok px-3 py-1 text-xs font-black text-black">Activer les {proposed} playbooks relus</button>}
                  {pol.mode !== 'SEED' && (confirmDel === pol.id
                    ? <><button onClick={() => { setConfirmDel(null); run(() => api.removePolicy(pol.id)); }} className="rounded bg-hi px-2.5 py-1 text-xs font-black text-white">Confirmer la suppression</button>
                        <button onClick={() => setConfirmDel(null)} className="text-xs text-mute">annuler</button></>
                    : <button onClick={() => setConfirmDel(pol.id)} className="rounded border border-line px-2.5 py-1 text-xs font-bold text-mute hover:bg-panel2">Supprimer</button>)}
                </span>
              </div>
              {!pbs.length && <p className="text-sm text-dim">Aucun playbook tiré de ce document.</p>}
              <div className="space-y-2">
                {pbs.map((p) => <PlaybookCard key={p.id} p={p} onStatus={(on) => run(() => api.playbookStatus(p.id, on))} onSeverity={(s) => run(() => api.playbookSeverity(p.id, s))} />)}
              </div>
              {!!pol.report?.skipped?.length && (
                <details className="mt-2 text-[12px] text-dim">
                  <summary className="cursor-pointer font-bold">{pol.report.skipped.length} passage(s) non traduit(s)</summary>
                  <ul className="mt-1 space-y-0.5 pl-3">{pol.report.skipped.map((s, i) => <li key={i}>• <i>{s.section.slice(0, 90)}</i> : {s.reason}</li>)}</ul>
                </details>
              )}
            </section>
          );
        })}
        {!!orphans.length && <section className="space-y-2">{orphans.map((p) => <PlaybookCard key={p.id} p={p} onStatus={(on) => run(() => api.playbookStatus(p.id, on))} onSeverity={(s) => run(() => api.playbookSeverity(p.id, s))} />)}</section>}
      </main>
    </div>
  );
}
