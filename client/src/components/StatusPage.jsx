import { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function StatusPage() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const load = () => api('/status').then(setStatus).catch((e) => setError(e.message));
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);

  if (error) return <p className="error">{error}</p>;
  if (!status) return <p>Loading…</p>;

  return (
    <div className="card">
      <h2>{status.operational ? '✅ All systems operational' : '⚠️ Some services are affected'}</h2>
      {status.services.map((s) => (
        <div key={s.service} className={`service ${s.state}`}>
          <b>{s.service}</b> — {s.state}
          <ul>{s.incidents.map((i, k) => <li key={k}>{i.title} ({i.severity})</li>)}</ul>
        </div>
      ))}
    </div>
  );
}
