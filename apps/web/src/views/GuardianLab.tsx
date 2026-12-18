import { useEffect, useState } from 'react';
import { api, type Alert, type Notification, type ProfileRow, type Reputation, type TransferResult } from '../api';
import { IllicoPhone } from '../components/IllicoPhone';
import { SevBadge, fmt$ } from '../components/Severity';

const RESULT: Record<TransferResult['status'], { label: string; cls: string; text: string }> = {
  COMPLETED: { label: 'Transfert effectué', cls: 'bg-ok/15 text-ok', text: 'Aucun signal : l’argent est parti.' },
  HELD: { label: 'Transfert retenu', cls: 'bg-med/15 text-med', text: 'Retenu par les règles anti-fraude, l’agent Bleu enquête.' },
  BLOCKED: { label: 'Transfert bloqué', cls: 'bg-hi/15 text-hi2', text: 'Bloqué.' },
  CAPPED: { label: 'Plafonné (délai de sécurité)', cls: 'bg-med/15 text-med', text: 'Nouveau bénéficiaire : les premières 24 h sont plafonnées.' },
  CONFIRM_REQUIRED: { label: '« Est-ce une arnaque ? »', cls: 'bg-hi/15 text-hi2', text: 'Gros premier transfert juste après un appel : le client doit confirmer sur son téléphone.' },
};
const repTone = (s: number) => (s >= 60 ? 'text-hi2' : s >= 30 ? 'text-med' : 'text-ok');

/** Labo Guardian : tester les protections côté client (arnaque, délai, réputation, empreinte d'appareil). */
export function GuardianLab({ cooling, shield, notes, alerts, tick, onCooling, onAnswer, refresh }: {
  cooling: boolean; shield: boolean; notes: Notification[]; alerts: Alert[]; tick: number;
  onCooling: () => void; onAnswer: (n: Notification, v: string) => void; refresh: () => void;
}) {
  const [people, setPeople] = useState<ProfileRow[]>([]);
  const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [amount, setAmount] = useState(250);
  const [call, setCall] = useState(true); const [callMin, setCallMin] = useState(3);
  const [res, setRes] = useState<TransferResult | null>(null); const [err, setErr] = useState('');
  const [rep, setRep] = useState<(Reputation & { name: string }) | null>(null);
  const [acc, setAcc] = useState({ name: 'Nouveau client', phone: '+243 81 000 0001', deviceId: 'emu-pixel-01' });
  const [accRes, setAccRes] = useState('');
  useEffect(() => { api.profiles().then((p) => { setPeople(p); if (!from && p.length) { const a = [...p].filter((x) => x.id.startsWith('cust-') && x.status === 'ACTIVE').sort((x, y) => (y.balance ?? 0) - (x.balance ?? 0))[0] ?? p[0]; setFrom(a.id); setTo(p.find((x) => x.id !== a.id && x.status === 'ACTIVE' && x.name.startsWith('Mule'))?.phone ?? p.find((x) => x.id !== a.id)?.phone ?? ''); } }).catch(() => {}); }, [tick]);
  useEffect(() => { if (to) api.reputation(to).then(setRep).catch(() => setRep(null)); }, [to, tick]);

  const send = async () => {
    setErr(''); setRes(null);
    try { setRes(await api.transfer({ fromCustomerId: from, toPhone: to, amount, callEndedMinutesAgo: call ? callMin : null })); }
    catch (e: any) { setErr(e.message); } finally { refresh(); }
  };
  const sharedDevice = async () => {
    const other = people.find((p) => p.id === from);
    if (!other) return;
    const d = (await api.profile(other.id)).devices[0]?.deviceId;
    if (d) setAcc({ ...acc, deviceId: d });
  };
  const open = async () => {
    setAccRes('');
    try { const c = await api.createAccount(acc); setAccRes(`Compte ouvert : ${c.name}.`); setAcc({ ...acc, phone: acc.phone.replace(/\d$/, (x) => String((+x + 1) % 10)) }); }
    catch (e: any) { setAccRes(`Erreur : ${e.message}`); } finally { refresh(); }
  };
  const deviceAlerts = alerts.filter((a) => a.entityType === 'DEVICE').slice(0, 5);
  const input = 'rounded border border-line bg-bg px-2 py-1.5 text-sm outline-none focus:border-link';

  return (
    <div className="flex min-h-0 flex-1 gap-4 overflow-y-auto p-4">
      <div className="min-w-0 flex-1 space-y-4">
        {!shield && <div className="rounded-md border border-med/50 bg-med/10 px-3 py-2 text-sm text-med">Le bouclier est OFF : les protections ci-dessous ne s’appliquent pas. Activez-le dans la barre du haut.</div>}

        <section className="rounded-lg border border-line bg-panel p-4">
          <h3 className="mb-3 text-xs font-black uppercase tracking-wider text-mute">Simuler un transfert client</h3>
          <div className="grid grid-cols-[1fr_1fr_120px] gap-3 text-sm">
            <label className="flex flex-col gap-1"><span className="text-xs text-dim">Expéditeur</span>
              <select value={from} onChange={(e) => setFrom(e.target.value)} className={input}>{people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.balance !== undefined ? ` · solde ${fmt$(p.balance)}` : ''}{p.status === 'FROZEN' ? ' · gelé' : ''}</option>)}</select></label>
            <label className="flex flex-col gap-1"><span className="text-xs text-dim">Bénéficiaire</span>
              <select value={to} onChange={(e) => setTo(e.target.value)} className={input}>{people.filter((p) => p.id !== from).map((p) => <option key={p.id} value={p.phone}>{p.name} ({p.phone})</option>)}</select></label>
            <label className="flex flex-col gap-1"><span className="text-xs text-dim">Montant ($)</span>
              <input type="number" min={1} value={amount} onChange={(e) => setAmount(+e.target.value)} className={input} /></label>
          </div>
          <div className="mt-3 flex items-center gap-3 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" checked={call} onChange={(e) => setCall(e.target.checked)} /> Le client sort d’un appel téléphonique, terminé il y a</label>
            <input type="number" min={0} disabled={!call} value={callMin} onChange={(e) => setCallMin(+e.target.value)} className={`${input} w-16`} /> min
            <button onClick={send} disabled={!from || !to} className="ml-auto rounded bg-brand px-4 py-1.5 font-black text-white disabled:opacity-50">Envoyer</button>
          </div>
          {err && <p className="mt-2 text-sm text-hi2">{err}</p>}
          {res && (
            <div className={`mt-3 rounded-md px-3 py-2 text-sm ${RESULT[res.status].cls}`}>
              <b>{RESULT[res.status].label}.</b> {res.status === 'BLOCKED' && res.reason ? `Motif : ${res.reason}.` : RESULT[res.status].text}
              {res.status === 'CAPPED' && <> Encore autorisé aujourd’hui vers ce bénéficiaire : <b>{fmt$(res.allowed ?? 0)}</b>.</>}
              {res.status === 'CONFIRM_REQUIRED' && <> Répondez dans Messages, sur le téléphone à droite.</>}
            </div>
          )}
        </section>

        <div className="grid grid-cols-2 gap-4">
          <section className="rounded-lg border border-line bg-panel p-4">
            <h3 className="mb-2 text-xs font-black uppercase tracking-wider text-mute">Réputation du bénéficiaire</h3>
            {!rep ? <p className="text-sm text-dim">Choisissez un bénéficiaire.</p> : (
              <>
                <div className="flex items-baseline gap-2"><span className={`text-3xl font-black ${repTone(rep.score)}`}>{rep.score}</span><span className="text-sm text-dim">/100 · {rep.name}</span></div>
                <p className="text-xs text-dim">{rep.newSenders} nouvel(s) expéditeur(s) sur 24 h. Au-delà de 60, mule probable.</p>
                <ul className="mt-2 space-y-0.5">{rep.reasons.length ? rep.reasons.map((r) => <li key={r.label} className="text-[13px]">• {r.label} <b className="text-mute">+{r.points}</b></li>) : <li className="text-[13px] text-dim">Aucun signal.</li>}</ul>
              </>
            )}
          </section>
          <section className="rounded-lg border border-line bg-panel p-4">
            <h3 className="mb-2 text-xs font-black uppercase tracking-wider text-mute">Délai de sécurité intelligent</h3>
            <p className="text-sm text-mute">Pendant 24 h, les transferts vers un nouveau bénéficiaire sont plafonnés à <b className="text-ink">100 $</b> au total.</p>
            <button onClick={onCooling} className={`mt-3 rounded px-3 py-1.5 text-sm font-black ${cooling ? 'bg-ok text-black' : 'bg-line text-ink'}`}>{cooling ? 'Délai de sécurité : ACTIVÉ' : 'Délai de sécurité : désactivé'}</button>
          </section>
        </div>

        <section className="rounded-lg border border-line bg-panel p-4">
          <h3 className="mb-3 text-xs font-black uppercase tracking-wider text-mute">Empreinte d’appareil : ouvrir un compte</h3>
          <div className="grid grid-cols-3 gap-3 text-sm">
            <input value={acc.name} onChange={(e) => setAcc({ ...acc, name: e.target.value })} className={input} placeholder="Nom" />
            <input value={acc.phone} onChange={(e) => setAcc({ ...acc, phone: e.target.value })} className={input} placeholder="Téléphone" />
            <input value={acc.deviceId} onChange={(e) => setAcc({ ...acc, deviceId: e.target.value })} className={input} placeholder="Identifiant de l’appareil" />
          </div>
          <div className="mt-3 flex items-center gap-2 text-sm">
            <button onClick={() => setAcc({ ...acc, deviceId: 'emu-pixel-01' })} className="rounded border border-line px-2.5 py-1 text-xs font-bold hover:bg-panel2">Émulateur</button>
            <button onClick={sharedDevice} className="rounded border border-line px-2.5 py-1 text-xs font-bold hover:bg-panel2">Même téléphone que l’expéditeur</button>
            <button onClick={() => setAcc({ ...acc, deviceId: `tel-${Math.random().toString(36).slice(2, 8)}` })} className="rounded border border-line px-2.5 py-1 text-xs font-bold hover:bg-panel2">Téléphone neuf</button>
            <button onClick={open} className="ml-auto rounded bg-brand px-4 py-1.5 font-black text-white">Ouvrir le compte</button>
          </div>
          {accRes && <p className="mt-2 text-sm text-mute">{accRes}</p>}
          <h4 className="mb-1 mt-3 text-[11px] font-black uppercase tracking-wider text-dim">Alertes appareil</h4>
          {!deviceAlerts.length && <p className="text-sm text-dim">Aucune pour l’instant.</p>}
          <ul className="space-y-1">{deviceAlerts.map((a) => (
            <li key={a.id} className="flex items-center gap-2 rounded bg-panel2 px-2.5 py-1.5 text-sm"><SevBadge level={a.severity} /><span className="font-mono text-[11px] text-dim">{new Date(a.createdAt).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span><span className="min-w-0 flex-1 truncate">{a.explanation}</span></li>
          ))}</ul>
        </section>
      </div>
      <aside className="w-[290px] shrink-0">
        {from && <IllicoPhone key={from} initial={from} notes={notes} tick={tick} onAnswer={onAnswer} refresh={refresh} />}
      </aside>
    </div>
  );
}
