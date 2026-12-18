import { useState } from 'react';
import { api, session, type User } from './api';

export function Login({ onLogin }: { onLogin: (u: User) => void }) {
  const [username, setUsername] = useState('ingenieur');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { const r = await api.login(username, password); session.set(r.token); onLogin(r.user); }
    catch (e: any) { setErr(e.message === 'Failed to fetch' ? "L'API ne répond pas : lancez « demarrer.bat » ou « npm run dev:api »." : e.message); }
    finally { setBusy(false); }
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-bar p-6">
      <form onSubmit={submit} className="w-full max-w-sm rounded-xl border border-line bg-panel p-7 shadow-2xl">
        <div className="flex items-center gap-3">
          <svg width="34" height="38" viewBox="0 0 30 34" aria-hidden><path d="M15 1 28 6v10c0 8-5.6 14.4-13 17C7.6 30.4 2 24 2 16V6z" fill="#2F7BF5" /><path d="m9 17 4 4 8-9" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <div>
            <div className="text-xl font-black tracking-wide">MOKENGELI</div>
            <div className="text-[12px] text-mute">Console antifraude · agents Bleu et Gardien</div>
          </div>
        </div>
        <span className="mt-4 inline-block rounded bg-hi px-2 py-0.5 text-xs font-black tracking-widest text-white">SIMULATION</span>
        <label className="mt-5 block text-xs font-bold text-mute">Identifiant</label>
        <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username"
          className="mt-1 w-full rounded border border-line bg-bg px-3 py-2 outline-none focus:border-link" />
        <label className="mt-3 block text-xs font-bold text-mute">Mot de passe</label>
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus
          className="mt-1 w-full rounded border border-line bg-bg px-3 py-2 outline-none focus:border-link" />
        {err && <p className="mt-3 text-sm text-hi2">{err}</p>}
        <button disabled={busy || !password} className="mt-5 w-full rounded bg-brand py-2.5 font-black text-white disabled:opacity-50">{busy ? 'Connexion…' : 'Se connecter'}</button>
        <p className="mt-4 text-[11px] leading-snug text-dim">Comptes de démo : <b>ingenieur</b> ou <b>analyste</b>, mot de passe <b>mokengeli</b>. Données entièrement fictives. Ce n'est pas l'application illicocash.</p>
      </form>
    </div>
  );
}
