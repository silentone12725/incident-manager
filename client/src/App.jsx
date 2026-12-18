import { useEffect, useState } from 'react';
import { api, setUnauthorizedHandler } from './api.js';
import Login from './components/Login.jsx';
import Dashboard from './components/Dashboard.jsx';
import StatusPage from './components/StatusPage.jsx';

export default function App() {
  const [authed, setAuthed] = useState(false);
  const [checking, setChecking] = useState(true);
  const [view, setView] = useState('dashboard');

  // Sign out: clear the cookie on the server (best effort), then leave the dashboard.
  const logout = () => {
    api('/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthed(false);
  };

  useEffect(() => {
    setUnauthorizedHandler(logout);
    api('/auth/me')
      .then(() => setAuthed(true))
      .catch(() => setAuthed(false))
      .finally(() => setChecking(false));
  }, []);

  if (checking) return <p>Loading…</p>;

  return (
    <div className="app">
      <header>
        <h1>Incident Manager</h1>
        <nav>
          <button className={view === 'dashboard' ? 'active' : ''} onClick={() => setView('dashboard')}>Incidents</button>
          <button className={view === 'status' ? 'active' : ''} onClick={() => setView('status')}>Status page</button>
          {authed && <button onClick={logout}>Log out</button>}
        </nav>
      </header>
      <main>
        {view === 'status' ? <StatusPage /> : authed ? <Dashboard onUnauthorized={logout} /> : <Login onAuthed={() => setAuthed(true)} />}
      </main>
    </div>
  );
}
