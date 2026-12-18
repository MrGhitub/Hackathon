import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { Login } from './Login';
import { api, session, type User } from './api';

function Root() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  useEffect(() => { if (!session.token) { setUser(null); return; } api.me().then(setUser).catch(() => { session.clear(); setUser(null); }); }, []);
  if (user === undefined) return null;
  if (!user) return <Login onLogin={setUser} />;
  return <App user={user} onLogout={() => { api.logout().catch(() => undefined); session.clear(); setUser(null); }} />;
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>);
