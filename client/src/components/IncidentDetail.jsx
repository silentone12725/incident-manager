import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';

export default function IncidentDetail({ id, onBack }) {
  const [incident, setIncident] = useState(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(() => api(`/incidents/${id}`).then(setIncident).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);

  async function act(path, body) {
    setError('');
    try {
      setIncident(await api(`/incidents/${id}/${path}`, { method: 'POST', body }));
      setNote('');
    } catch (e) {
      setError(e.message);
    }
  }

  if (!incident) return <p>{error || 'Loading…'}</p>;

  return (
    <div className="card">
      <button onClick={onBack}>← Back</button>
      <h2>{incident.title} <span className={`badge ${incident.severity}`}>{incident.severity}</span></h2>
      <p>{incident.service} · {incident.status} · {incident.alertCount} alert(s){incident.escalationLevel > 0 && <> · <span className="badge high">Escalation level {incident.escalationLevel}</span></>}</p>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button disabled={incident.status !== 'triggered'} onClick={() => act('ack')}>Acknowledge</button>
        <button disabled={incident.status === 'resolved'} onClick={() => act('resolve')}>Resolve</button>
      </div>
      <h3>Timeline</h3>
      <ul className="timeline">
        {incident.timeline.map((t, i) => (
          <li key={i}><b>{t.type}</b> — {t.message || ''} <em>{t.by} · {new Date(t.at).toLocaleString()}</em></li>
        ))}
      </ul>
      <form onSubmit={(e) => { e.preventDefault(); if (note.trim()) act('notes', { message: note }); }}>
        <input placeholder="Add a note…" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
        <button>Add note</button>
      </form>
    </div>
  );
}
