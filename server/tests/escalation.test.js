const { describe, it, before, after, afterEach } = require('node:test');
const request = require('supertest');
const { expect } = require('./helpers');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../src/app');
const Incident = require('../src/models/Incident');
const { escalateStale, MAX_ESCALATION_LEVEL } = require('../src/services/escalation');

const T = 60_000;
const DAY = 24 * 3600 * 1000;
const NOW = new Date('2026-01-01T12:00:00.000Z');
const ago = (ms, from = NOW) => new Date(from.getTime() - ms);
const plus = (ms, from = NOW) => new Date(from.getTime() + ms);

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
afterEach(async () => {
  for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
});

let seq = 0;
function make(fields = {}) {
  seq += 1;
  return Incident.create({
    fingerprint: `fp-${seq}`,
    title: `Incident ${seq}`,
    timeline: [{ type: 'triggered', message: 'Incident created from alert' }],
    ...fields,
  });
}
const reload = (inc) => Incident.findById(inc._id);
const escalatedEntries = (doc) => doc.timeline.filter((e) => e.type === 'escalated');

async function login() {
  const res = await request(app).post('/api/auth/register').send({ name: 'Ada', email: 'ada@example.com', password: 'password123' });
  return res.body.token;
}

describe('escalateStale', () => {
  it('does not escalate a triggered incident 1 ms short of the threshold', async () => {
    const inc = await make({ firstAlertAt: ago(T - 1) });
    expect(await escalateStale(NOW, T)).toBe(0);
    const doc = await reload(inc);
    expect(doc.escalationLevel).toBe(0);
    expect(doc.lastEscalatedAt).toBe(undefined);
    expect(doc.timeline.length).toBe(1);
  });

  it('escalates a triggered incident exactly at the threshold', async () => {
    const inc = await make({ firstAlertAt: ago(T) });
    expect(await escalateStale(NOW, T)).toBe(1);
    const doc = await reload(inc);
    expect(doc.escalationLevel).toBe(1);
    expect(doc.lastEscalatedAt.getTime()).toBe(NOW.getTime());
    expect(doc.timeline.length).toBe(2);
  });

  it('accepts now as a number, as server.js passes Date.now()', async () => {
    const inc = await make({ firstAlertAt: ago(T) });
    expect(await escalateStale(NOW.getTime(), T)).toBe(1);
    expect((await reload(inc)).escalationLevel).toBe(1);
  });

  it('only escalates again a full threshold after lastEscalatedAt', async () => {
    const inc = await make({ firstAlertAt: ago(10 * T), escalationLevel: 1, lastEscalatedAt: ago(T - 1) });
    expect(await escalateStale(NOW, T)).toBe(0);
    expect((await reload(inc)).escalationLevel).toBe(1);

    await Incident.updateOne({ _id: inc._id }, { lastEscalatedAt: ago(T) });
    expect(await escalateStale(NOW, T)).toBe(1);
    const doc = await reload(inc);
    expect(doc.escalationLevel).toBe(2);
    expect(doc.lastEscalatedAt.getTime()).toBe(NOW.getTime());
  });

  it('ignores an old firstAlertAt once the incident has been escalated', async () => {
    const inc = await make({ firstAlertAt: ago(100 * T), escalationLevel: 1, lastEscalatedAt: ago(1000) });
    expect(await escalateStale(NOW, T)).toBe(0);
    expect((await reload(inc)).escalationLevel).toBe(1);
  });

  it('never escalates acknowledged or resolved incidents', async () => {
    const ack = await make({ status: 'acknowledged', firstAlertAt: ago(DAY) });
    const res = await make({ status: 'resolved', firstAlertAt: ago(DAY) });
    expect(await escalateStale(NOW, T)).toBe(0);
    for (const inc of [ack, res]) {
      const doc = await reload(inc);
      expect(doc.escalationLevel).toBe(0);
      expect(doc.timeline.length).toBe(1);
    }
  });

  it('stops at the maximum level', async () => {
    expect(MAX_ESCALATION_LEVEL).toBe(3);
    const inc = await make({ firstAlertAt: ago(T) });
    const counts = [];
    for (let i = 0; i < 6; i++) counts.push(await escalateStale(plus(i * T), T));
    expect(counts).toEqual([1, 1, 1, 0, 0, 0]);
    const doc = await reload(inc);
    expect(doc.escalationLevel).toBe(3);
    expect(escalatedEntries(doc).length).toBe(3);
    expect(doc.lastEscalatedAt.getTime()).toBe(plus(2 * T).getTime());
  });

  it('escalates a legacy incident that has no escalationLevel or lastEscalatedAt', async () => {
    const { insertedId } = await Incident.collection.insertOne({
      fingerprint: 'legacy',
      title: 'Legacy incident',
      service: 'unknown',
      severity: 'medium',
      status: 'triggered',
      alertCount: 1,
      firstAlertAt: ago(DAY),
      lastAlertAt: ago(DAY),
      timeline: [{ type: 'triggered', message: '', by: 'system', at: ago(DAY) }],
    });
    const raw = await Incident.collection.findOne({ _id: insertedId });
    expect('escalationLevel' in raw).toBe(false);
    expect('lastEscalatedAt' in raw).toBe(false);

    expect(await escalateStale(NOW, T)).toBe(1);
    const doc = await Incident.findById(insertedId);
    expect(doc.escalationLevel).toBe(1);
    expect(doc.lastEscalatedAt.getTime()).toBe(NOW.getTime());
    expect(escalatedEntries(doc).length).toBe(1);
  });

  it('writes a well-formed timeline entry for each level', async () => {
    const inc = await make({ firstAlertAt: ago(T) });
    await escalateStale(NOW, T);
    await escalateStale(plus(T), T);
    const entries = escalatedEntries(await reload(inc));
    expect(entries.length).toBe(2);
    [1, 2].forEach((level, i) => {
      expect(entries[i].type).toBe('escalated');
      expect(entries[i].message).toBe(`Escalated to level ${level}`);
      expect(entries[i].by).toBe('system');
      expect(entries[i].at.getTime()).toBe(plus(i * T).getTime());
    });
  });

  it('escalates only the due incidents in a mixed batch', async () => {
    const due1 = await make({ firstAlertAt: ago(T) });
    const due2 = await make({ firstAlertAt: ago(2 * T) });
    const notDue = await make({ firstAlertAt: ago(T - 1) });
    expect(await escalateStale(NOW, T)).toBe(2);
    expect((await reload(due1)).escalationLevel).toBe(1);
    expect((await reload(due2)).escalationLevel).toBe(1);
    expect((await reload(notDue)).escalationLevel).toBe(0);
  });

  it('is idempotent for the same now: first call escalates, second does nothing', async () => {
    const inc = await make({ firstAlertAt: ago(T) });
    expect(await escalateStale(NOW, T)).toBe(1);
    expect(await escalateStale(NOW, T)).toBe(0);
    const doc = await reload(inc);
    expect(doc.escalationLevel).toBe(1);
    expect(escalatedEntries(doc).length).toBe(1);
  });

  it('escalates once when two calls with the same now run in parallel', async () => {
    const inc = await make({ firstAlertAt: ago(T) });
    const [a, b] = await Promise.all([escalateStale(NOW, T), escalateStale(NOW, T)]);
    expect(a + b).toBe(1);
    const doc = await reload(inc);
    expect(doc.escalationLevel).toBe(1);
    expect(escalatedEntries(doc).length).toBe(1);
  });
});

describe('lifecycle after escalation', () => {
  it('still acknowledges and resolves an escalated incident', async () => {
    const auth = { Authorization: `Bearer ${await login()}` };
    const inc = await make({ firstAlertAt: ago(T) });
    await escalateStale(NOW, T);

    expect((await request(app).post(`/api/incidents/${inc.id}/ack`).set(auth)).status).toBe(200);
    expect((await request(app).post(`/api/incidents/${inc.id}/resolve`).set(auth)).status).toBe(200);

    const detail = await request(app).get(`/api/incidents/${inc.id}`).set(auth);
    expect(detail.body.status).toBe('resolved');
    expect(detail.body.escalationLevel).toBe(1);
    expect(detail.body.timeline.map((t) => t.type)).toEqual(['triggered', 'escalated', 'acknowledged', 'resolved']);
  });

  it('resolves an escalated incident straight from triggered', async () => {
    const auth = { Authorization: `Bearer ${await login()}` };
    const inc = await make({ firstAlertAt: ago(T) });
    await escalateStale(NOW, T);

    const res = await request(app).post(`/api/incidents/${inc.id}/resolve`).set(auth);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('resolved');
    expect(res.body.escalationLevel).toBe(1);
  });
});
