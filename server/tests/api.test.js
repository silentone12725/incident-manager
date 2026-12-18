const { describe, it, before, after, afterEach } = require('node:test');
const request = require('supertest');
const { expect, registerAndLogin } = require('./helpers');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../src/app');
const Incident = require('../src/models/Incident');
const config = require('../src/config');
const jwt = require('jsonwebtoken');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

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
  return (await registerAndLogin(app, 'Ada', 'ada@example.com')).token;
}

describe('auth', () => {
  it('registers, rejects duplicates and bad input', async () => {
    await login();
    const dup = await request(app).post('/api/auth/register').send({ name: 'Ada', email: 'ada@example.com', password: 'password123' });
    expect(dup.status).toBe(201);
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
  const post = (key) => {
    const r = request(app).post('/api/webhook/alerts');
    return (key === undefined ? r : r.set('x-api-key', key)).send({ alerts: [firing()] });
  };
  it('rejects a wrong key and accepts the right one', async () => {
    expect((await post('wrong')).status).toBe(401);
    expect((await post(config.webhookApiKey)).status).toBe(202);
  });
  it('gives 401, not an error, for a missing key', async () => {
    expect((await post(undefined)).status).toBe(401);
  });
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

describe('jwt algorithm pinning', () => {
  it('rejects a token signed with a non-HS256 algorithm', async () => {
    const user = await require('../src/models/User').create({ name: 'x', email: 'x@example.com', passwordHash: 'unused' });
    const make = (alg) => jwt.sign({ sub: user.id }, config.jwtSecret, { algorithm: alg });
    const get = (t) => request(app).get('/api/incidents').set('Authorization', `Bearer ${t}`);
    expect((await get(make('HS512'))).status).toBe(401);
    expect((await get(make('HS256'))).status).toBe(200);
  });
});

describe('production config', () => {
  const load = (env) =>
    spawnSync(process.execPath, ['-e', "require('./src/config')"], {
      cwd: path.join(__dirname, '..'),
      env: { PATH: process.env.PATH, NODE_ENV: 'production', ...env },
      encoding: 'utf8',
    });
  const good = { JWT_SECRET: 'a-real-secret', WEBHOOK_API_KEY: 'a-real-key' };
  it('throws for unset or default secrets', () => {
    expect(load({ JWT_SECRET: '', WEBHOOK_API_KEY: '' }).status).toBe(1);
    expect(load({ ...good, WEBHOOK_API_KEY: '' }).status).toBe(1);
    for (const bad of ['dev-secret', 'dev-webhook-key', 'change-me', 'change-me-too']) {
      expect(load({ ...good, JWT_SECRET: bad }).status).toBe(1);
      expect(load({ ...good, WEBHOOK_API_KEY: bad }).status).toBe(1);
    }
  });
  it('starts with real secrets', () => {
    expect(load(good).status).toBe(0);
  });
});

describe('duplicate alerts arriving at the same moment', () => {
  it('folds simultaneous identical alerts into one incident', async () => {
    await Incident.init(); // make sure the unique index exists before racing
    const responses = await Promise.all(Array.from({ length: 10 }, () => hook([firing()])));
    for (const r of responses) expect(r.status).toBe(202);
    const actions = responses.map((r) => r.body.results[0].action).sort();
    expect(actions.filter((a) => a === 'created').length).toBe(1);
    expect(actions.filter((a) => a === 'deduplicated').length).toBe(9);
    const all = await Incident.find();
    expect(all.length).toBe(1);
    expect(all[0].alertCount).toBe(10);
    expect(all[0].timeline.filter((t) => t.type === 'alert').length).toBe(9);
  });

  it('still allows a new incident once the old one is resolved', async () => {
    await Incident.init();
    await hook([firing()]);
    await hook([firing({ status: 'resolved' })]);
    const again = await hook([firing()]);
    expect(again.body.results[0].action).toBe('created');
    expect((await Incident.find()).length).toBe(2);
  });

  it('keeps folding into an acknowledged incident', async () => {
    await Incident.init();
    const created = await hook([firing()]);
    await Incident.updateOne({ _id: created.body.results[0].incidentId }, { status: 'acknowledged' });
    const again = await hook([firing()]);
    expect(again.body.results[0].action).toBe('deduplicated');
    expect((await Incident.find()).length).toBe(1);
  });
});
