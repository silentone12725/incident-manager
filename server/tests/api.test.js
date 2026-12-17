const { describe, it, before, after, afterEach } = require('node:test');
const request = require('supertest');
const { expect } = require('./helpers');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../src/app');
const config = require('../src/config');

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

const hook = (alerts) =>
  request(app).post('/api/webhook/alerts').set('x-api-key', config.webhookApiKey).send({ alerts });
const firing = (extra = {}) => ({
  status: 'firing',
  labels: { alertname: 'HighCPU', service: 'payments', severity: 'critical' },
  annotations: { summary: 'CPU > 90%' },
  ...extra,
});

async function login() {
  const res = await request(app).post('/api/auth/register').send({ name: 'Ada', email: 'ada@example.com', password: 'password123' });
  return res.body.token;
}

describe('auth', () => {
  it('registers, rejects duplicates and bad input', async () => {
    await login();
    const dup = await request(app).post('/api/auth/register').send({ name: 'Ada', email: 'ada@example.com', password: 'password123' });
    expect(dup.status).toBe(409);
    const bad = await request(app).post('/api/auth/register').send({ name: '', email: 'nope', password: '1' });
    expect(bad.status).toBe(400);
  });
  it('logs in and rejects wrong password', async () => {
    await login();
    expect((await request(app).post('/api/auth/login').send({ email: 'ada@example.com', password: 'password123' })).status).toBe(200);
    expect((await request(app).post('/api/auth/login').send({ email: 'ada@example.com', password: 'wrong-pass' })).status).toBe(401);
  });
  it('protects incident routes', async () => {
    expect((await request(app).get('/api/incidents')).status).toBe(401);
  });
});

describe('webhook', () => {
  it('requires the api key', async () => {
    const res = await request(app).post('/api/webhook/alerts').send({ alerts: [firing()] });
    expect(res.status).toBe(401);
  });
  it('rejects malformed payloads', async () => {
    expect((await hook([])).status).toBe(400);
  });
  it('creates an incident then deduplicates repeats', async () => {
    const a = await hook([firing()]);
    expect(a.body.results[0].action).toBe('created');
    const b = await hook([firing()]);
    expect(b.body.results[0].action).toBe('deduplicated');
    const token = await login();
    const list = await request(app).get('/api/incidents').set('Authorization', `Bearer ${token}`);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].alertCount).toBe(2);
  });
  it('auto-resolves on a resolved alert', async () => {
    await hook([firing()]);
    const r = await hook([firing({ status: 'resolved' })]);
    expect(r.body.results[0].action).toBe('resolved');
    const again = await hook([firing({ status: 'resolved' })]);
    expect(again.body.results[0].action).toBe('ignored');
  });
  it('opens a new incident after the previous one was resolved', async () => {
    await hook([firing()]);
    await hook([firing({ status: 'resolved' })]);
    const r = await hook([firing()]);
    expect(r.body.results[0].action).toBe('created');
  });
});

describe('incident lifecycle', () => {
  it('acknowledges, resolves, and blocks invalid transitions', async () => {
    const token = await login();
    const auth = { Authorization: `Bearer ${token}` };
    const { body } = await hook([firing()]);
    const id = body.results[0].incidentId;

    expect((await request(app).post(`/api/incidents/${id}/ack`).set(auth)).status).toBe(200);
    expect((await request(app).post(`/api/incidents/${id}/ack`).set(auth)).status).toBe(409);
    expect((await request(app).post(`/api/incidents/${id}/notes`).set(auth).send({ message: 'Investigating' })).status).toBe(201);
    expect((await request(app).post(`/api/incidents/${id}/resolve`).set(auth)).status).toBe(200);
    expect((await request(app).post(`/api/incidents/${id}/resolve`).set(auth)).status).toBe(409);

    const detail = await request(app).get(`/api/incidents/${id}`).set(auth);
    expect(detail.body.timeline.map((t) => t.type)).toEqual(['triggered', 'acknowledged', 'note', 'resolved']);
  });
  it('returns 400 for bad ids and 404 for unknown ones', async () => {
    const token = await login();
    const auth = { Authorization: `Bearer ${token}` };
    expect((await request(app).get('/api/incidents/not-an-id').set(auth)).status).toBe(400);
    expect((await request(app).get(`/api/incidents/${new mongoose.Types.ObjectId()}`).set(auth)).status).toBe(404);
  });
  it('computes MTTA/MTTR stats and the public status page', async () => {
    const token = await login();
    const auth = { Authorization: `Bearer ${token}` };
    const { body } = await hook([firing()]);
    const status = await request(app).get('/api/status');
    expect(status.body.operational).toBe(false);
    expect(status.body.services[0].state).toBe('outage');
    await request(app).post(`/api/incidents/${body.results[0].incidentId}/ack`).set(auth);
    const stats = await request(app).get('/api/incidents/stats').set(auth);
    expect(stats.body.total).toBe(1);
    expect(stats.body.mttaSeconds).not.toBeNull();
  });
});
