import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import IncidentDetail from './IncidentDetail.jsx';

const fmt = (s) => (s == null ? '—' : s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${(s / 3600).toFixed(1)}h`);

export default function Dashboard({ onUnauthorized }) {
  const [stats, setStats] = useState(null);
  const [data, setData] = useState({ items: [], total: 0, pages: 1 });
  const [filters, setFilters] = useState({ status: '', severity: '', page: 1 });
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
      const [s, list] = await Promise.all([api('/incidents/stats'), api(`/incidents?${qs}`)]);
      setStats(s);
      setData(list);
      setError('');
    } catch (err) {
      if (err && err.status === 401 && onUnauthorized) {
        onUnauthorized();
        return;
      }
      setError(err.message);
    }
  }, [filters]);

  useEffect(() => {
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [load]);

  const setFilter = (k) => (e) => setFilters({ ...filters, [k]: e.target.value, page: 1 });

  if (selected) return <IncidentDetail id={selected} onBack={() => { setSelected(null); load(); }} />;

  return (
    <>
      {error && <p className="error">{error}</p>}
      {stats && (
        <section className="stats">
          <div className="card"><b>{stats.open}</b><span>Open</span></div>
          <div className="card"><b>{stats.total}</b><span>Total</span></div>
          <div className="card"><b>{fmt(stats.mttaSeconds)}</b><span>Avg MTTA</span></div>
          <div className="card"><b>{fmt(stats.mttrSeconds)}</b><span>Avg MTTR</span></div>
        </section>
      )}
      <div className="filters">
        <select value={filters.status} onChange={setFilter('status')}>
          <option value="">All statuses</option>
          <option value="triggered">Triggered</option>
          <option value="acknowledged">Acknowledged</option>
          <option value="resolved">Resolved</option>
        </select>
        <select value={filters.severity} onChange={setFilter('severity')}>
          <option value="">All severities</option>
          {['critical', 'high', 'medium', 'low'].map((s) => <option key={s}>{s}</option>)}
        </select>
      </div>
      <table className="card">
        <thead><tr><th>Severity</th><th>Title</th><th>Service</th><th>Status</th><th>Alerts</th><th>Last alert</th></tr></thead>
        <tbody>
          {data.items.length === 0 && <tr><td colSpan="6" className="empty">No incidents</td></tr>}
          {data.items.map((i) => (
            <tr key={i._id} onClick={() => setSelected(i._id)}>
              <td><span className={`badge ${i.severity}`}>{i.severity}</span></td>
              <td>{i.title}</td>
              <td>{i.service}</td>
              <td>{i.status}{i.escalationLevel > 0 && <> <span className="badge high">L{i.escalationLevel}</span></>}</td>
              <td>{i.alertCount}</td>
              <td>{new Date(i.lastAlertAt).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="pager">
        <button disabled={filters.page <= 1} onClick={() => setFilters({ ...filters, page: filters.page - 1 })}>Prev</button>
        <span>Page {data.page} of {data.pages || 1}</span>
        <button disabled={filters.page >= data.pages} onClick={() => setFilters({ ...filters, page: filters.page + 1 })}>Next</button>
      </div>
    </>
  );
}
