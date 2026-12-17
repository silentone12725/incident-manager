import { useState } from 'react';
import { getToken, setToken } from './api.js';
import Login from './components/Login.jsx';
import Dashboard from './components/Dashboard.jsx';
import StatusPage from './components/StatusPage.jsx';

export default function App() {
  const [authed, setAuthed] = useState(Boolean(getToken()));
  const [view, setView] = useState('dashboard');

  const logout = () => {
    setToken(null);
    setAuthed(false);
  };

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
