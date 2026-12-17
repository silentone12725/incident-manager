const { describe, it, before, after, afterEach, mock } = require('node:test');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const request = require('supertest');
const { expect } = require('./helpers');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../src/app');
const Incident = require('../src/models/Incident');
const Schedule = require('../src/models/Schedule');
const User = require('../src/models/User');
const { currentOnCall } = require('../src/services/oncall');
const svc = require('../src/services/incidentService');
const { boot } = require('../src/boot');

const H = 3600000;
const SERVER_DIR = path.join(__dirname, '..');

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Schedule.createIndexes();
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
afterEach(async () => {
  for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
});

const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};
const silenceErrors = () => mock.method(console, 'error', () => {});

// Fail fast with a clear message instead of waiting forever for a step that never happens.
function within(promise, label, ms = 2000) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms waiting for ${label}`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

describe('currentOnCall', () => {
  const START = new Date('2026-01-01T09:00:00.000Z');
  const at = (slots) => new Date(START.getTime() + slots * H);
  const sched = (over = {}) => ({ members: ['a', 'b', 'c'], rotationHours: 1, startDate: START, ...over });

  it('picks the member whose slot contains now', () => {
    expect(currentOnCall(sched(), at(0.5))).toBe('a');
    expect(currentOnCall(sched(), at(1.5))).toBe('b');
    expect(currentOnCall(sched(), at(2.5))).toBe('c');
  });

  it('rounds down inside a slot (0.25 and 0.75 of a slot)', () => {
    // floor -> a; round or ceil would give b at 0.75, and ceil would give b at 0.25
    expect(currentOnCall(sched(), at(0.75))).toBe('a');
    expect(currentOnCall(sched(), at(0.25))).toBe('a');
    expect(currentOnCall(sched(), at(1.75))).toBe('b');
    expect(currentOnCall(sched(), at(1.25))).toBe('b');
  });

  it('selects the next member exactly at a handover, and the previous one 1 ms before', () => {
    expect(currentOnCall(sched(), at(1))).toBe('b');
    expect(currentOnCall(sched(), at(2))).toBe('c');
    expect(currentOnCall(sched(), new Date(at(1).getTime() - 1))).toBe('a');
  });

  it('wraps around after the last member', () => {
    expect(currentOnCall(sched(), at(3))).toBe('a');
    expect(currentOnCall(sched(), at(5.5))).toBe('c');
    expect(currentOnCall(sched(), at(7))).toBe('b');
  });

  it('is member 0 exactly at startDate and null before it', () => {
    expect(currentOnCall(sched(), START)).toBe('a');
    expect(currentOnCall(sched(), new Date(START.getTime() - 1))).toBe(null);
  });

  it('returns null for an empty or missing members list and a missing schedule', () => {
    expect(currentOnCall(sched({ members: [] }), at(1))).toBe(null);
    expect(currentOnCall(sched({ members: undefined }), at(1))).toBe(null);
    expect(currentOnCall(null, at(1))).toBe(null);
    expect(currentOnCall(undefined, at(1))).toBe(null);
  });

  it('always returns the only member of a one-person rotation', () => {
    for (let k = 0; k < 50; k++) expect(currentOnCall(sched({ members: ['solo'] }), at(k + 0.3))).toBe('solo');
  });

  it('handles fractional rotationHours exactly at the handover', () => {
    const s = sched({ rotationHours: 0.1 }); // 6 minutes
    expect(currentOnCall(s, new Date(START.getTime() + 360000))).toBe('b');
    expect(currentOnCall(s, new Date(START.getTime() + 359999))).toBe('a');
  });

  it('returns null for an invalid or non-Date now', () => {
    expect(currentOnCall(sched(), new Date('nope'))).toBe(null);
    expect(currentOnCall(sched(), at(1).getTime())).toBe(null);
    expect(currentOnCall(sched(), undefined)).toBe(null);
  });

  it('returns null for an unusable rotationHours', () => {
    for (const bad of [0, -1, NaN, 0.009, '1', Infinity, undefined, null]) {
      expect(currentOnCall(sched({ rotationHours: bad }), at(1))).toBe(null);
    }
  });

  it('returns null, never undefined, for a missing or invalid startDate', () => {
    for (const bad of [undefined, null, new Date('nope'), '2026-01-01T09:00:00Z']) {
      expect(currentOnCall(sched({ startDate: bad }), at(1))).toBe(null);
    }
  });

  it('returns null for malformed members', () => {
    expect(currentOnCall(sched({ members: 'abc' }), at(0.5))).toBe(null);
    expect(currentOnCall(sched({ members: { 0: 'a', length: 1 } }), at(0.5))).toBe(null);
    const sparse = ['a'];
    sparse[2] = 'c'; // index 1 is a hole
    expect(currentOnCall(sched({ members: sparse }), at(1.5))).toBe(null);
    expect(currentOnCall(sched({ members: ['a', null, 'c'] }), at(1.5))).toBe(null);
    expect(currentOnCall(sched({ members: ['a', undefined, 'c'] }), at(1.5))).toBe(null);
  });

  it('returns a non-id entry exactly as stored (it does not validate entries)', () => {
    expect(currentOnCall(sched({ members: [7, 8] }), at(0.5))).toBe(7);
  });
});

describe('Schedule unique index', () => {
  it('exists after createIndexes and is enforced by the database', async () => {
    const indexes = await Schedule.collection.indexes();
    const onKey = indexes.find((i) => i.key && i.key.key === 1);
    expect(onKey === undefined).toBe(false);
    expect(onKey.unique).toBe(true);

    await Schedule.collection.insertOne({ key: 'dup' });
    let code;
    try {
      await Schedule.collection.insertOne({ key: 'dup' });
    } catch (err) {
      code = err.code;
    }
    expect(code).toBe(11000);
  });
});

describe('boot (injected steps)', () => {
  it('does not listen or start jobs until createIndexes has finished', { timeout: 5000 }, async () => {
    const events = [];
    const started = deferred();
    const release = deferred();
    const done = boot({
      connect: async () => { events.push('connect'); },
      createIndexes: async () => {
        events.push('createIndexes:start');
        started.resolve();
        await release.promise;
        events.push('createIndexes:end');
      },
      listen: () => { events.push('listen'); },
      startJobs: () => { events.push('startJobs'); },
      exit: () => { events.push('exit'); },
    });

    await within(started.promise, 'boot to call createIndexes');
    expect(events).toEqual(['connect', 'createIndexes:start']);

    release.resolve();
    await within(done, 'boot to finish after createIndexes was released');
    expect(events).toEqual(['connect', 'createIndexes:start', 'createIndexes:end', 'listen', 'startJobs']);
  });

  it('exits 1 and never listens when createIndexes fails', { timeout: 5000 }, async () => {
    const logged = silenceErrors();
    const events = [];
    const codes = [];
    try {
      await within(boot({
        connect: async () => { events.push('connect'); },
        createIndexes: async () => { throw new Error('index build failed'); },
        listen: () => { events.push('listen'); },
        startJobs: () => { events.push('startJobs'); },
        exit: (code) => { codes.push(code); },
      }), 'boot to finish after createIndexes failed');
      expect(logged.mock.callCount() > 0).toBe(true);
    } finally {
      logged.mock.restore();
    }
    expect(codes).toEqual([1]);
    expect(events).toEqual(['connect']);
  });

  it('exits 1 and skips createIndexes when connect fails', { timeout: 5000 }, async () => {
    const logged = silenceErrors();
    const events = [];
    const codes = [];
    try {
      await within(boot({
        connect: async () => { throw new Error('no mongo'); },
        createIndexes: async () => { events.push('createIndexes'); },
        listen: () => { events.push('listen'); },
        startJobs: () => { events.push('startJobs'); },
        exit: (code) => { codes.push(code); },
      }), 'boot to finish after connect failed');
    } finally {
      logged.mock.restore();
    }
    expect(codes).toEqual([1]);
    expect(events).toEqual([]);
  });
});

describe('real server.js startup', () => {
  const freePort = () =>
    new Promise((resolve, reject) => {
      const srv = net.createServer();
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        const { port } = srv.address();
        srv.close(() => resolve(port));
      });
    });

  function startServer(mongoUri, port) {
    const child = spawn(process.execPath, ['src/server.js'], {
      cwd: SERVER_DIR,
      env: { ...process.env, PORT: String(port), MONGO_URI: mongoUri, ESCALATION_CHECK_SECONDS: '3600' },
    });
    const out = { stdout: '', stderr: '' };
    child.stdout.on('data', (d) => { out.stdout += d; });
    child.stderr.on('data', (d) => { out.stderr += d; });
    const closed = new Promise((resolve) => child.on('close', (code) => resolve(code)));
    return { child, out, closed };
  }

  const waitFor = async (check, ms = 10000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (check()) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  };

  it('listens only once the unique index exists', { timeout: 30000 }, async () => {
    const port = await freePort();
    const { child, out, closed } = startServer(mongod.getUri('startup-ok'), port);
    try {
      expect(await waitFor(() => out.stdout.includes('API listening'))).toBe(true);
      const health = await fetch(`http://127.0.0.1:${port}/api/health`);
      expect(health.status).toBe(200);
      const indexes = await mongoose.connection.useDb('startup-ok').collection('schedules').indexes();
      const onKey = indexes.find((i) => i.key && i.key.key === 1);
      expect(onKey === undefined).toBe(false);
      expect(onKey.unique).toBe(true);
    } finally {
      child.kill();
      await closed;
    }
  });

  it('exits non-zero and never listens when the index cannot be built', { timeout: 30000 }, async () => {
    // Two documents with the same key and no index yet: building the unique index must fail.
    await mongoose.connection.useDb('startup-fail').collection('schedules').insertMany([{ key: 'default' }, { key: 'default' }]);
    const port = await freePort();
    const { child, out, closed } = startServer(mongod.getUri('startup-fail'), port);
    let code;
    let refused = false;
    try {
      code = await Promise.race([closed, new Promise((r) => setTimeout(() => r('timeout'), 20000))]);
      try {
        // A listening server would answer; a dead one refuses. Never wait forever for a reply.
        await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) });
      } catch (err) {
        refused = err.name !== 'TimeoutError' && err.name !== 'AbortError';
      }
    } finally {
      child.kill();
      await closed;
    }
    expect(code === 'timeout').toBe(false);
    expect(code === 0).toBe(false);
    expect(out.stdout.includes('API listening')).toBe(false);
    expect(refused).toBe(true);
  });
});

describe('/api/oncall', () => {
  const register = async (name, email) => {
    const res = await request(app).post('/api/auth/register').send({ name, email, password: 'password123' });
    return { token: res.body.token, id: res.body.user.id };
  };
  async function setup() {
    const ada = await register('Ada', 'ada@example.com');
    const grace = await register('Grace', 'grace@example.com');
    await User.updateOne({ _id: ada.id }, { role: 'admin' }); // registration only creates members
    return { ada, grace, auth: { Authorization: `Bearer ${ada.token}` } };
  }
  const put = (auth, body) => request(app).put('/api/oncall').set(auth).send(body);
  const get = (auth) => request(app).get('/api/oncall').set(auth);
  const body = (members, over = {}) => ({ members, rotationHours: 12, startDate: '2026-01-01T09:00:00Z', ...over });

  it('requires a token for GET and PUT', async () => {
    expect((await request(app).get('/api/oncall')).status).toBe(401);
    expect((await request(app).put('/api/oncall').send({})).status).toBe(401);
  });

  it('rejects bad input with 400', async () => {
    const { ada, auth } = await setup();
    const cases = {
      'no body': {},
      'missing startDate': { members: [ada.id], rotationHours: 12 },
      'missing rotationHours': { members: [ada.id], startDate: '2026-01-01T09:00:00Z' },
      'missing members': { rotationHours: 12, startDate: '2026-01-01T09:00:00Z' },
      'empty members': body([]),
      '101 members': body(Array(101).fill(ada.id)),
      'not an object id': body(['not-an-id']),
      'unknown user': body([new mongoose.Types.ObjectId().toString()]),
      'rotationHours 0': body([ada.id], { rotationHours: 0 }),
      'rotationHours negative': body([ada.id], { rotationHours: -1 }),
      'rotationHours 0.009': body([ada.id], { rotationHours: 0.009 }),
      'rotationHours 8761': body([ada.id], { rotationHours: 8761 }),
      'rotationHours string': body([ada.id], { rotationHours: '12' }),
      'startDate Jan 1 2026': body([ada.id], { startDate: 'Jan 1 2026' }),
      'startDate date only': body([ada.id], { startDate: '2026-01-01' }),
      'startDate space separated': body([ada.id], { startDate: '2026-01-01 09:00' }),
      'startDate impossible day': body([ada.id], { startDate: '2026-02-30T00:00:00Z' }),
      'startDate nope': body([ada.id], { startDate: 'nope' }),
      'startDate number': body([ada.id], { startDate: 1700000000000 }),
    };
    for (const [label, payload] of Object.entries(cases)) {
      const res = await put(auth, payload);
      if (res.status !== 400) throw new Error(`${label}: expected 400, got ${res.status}`);
    }
    expect(await Schedule.countDocuments()).toBe(0);
  });

  it('accepts the rotationHours bounds and both offset forms of startDate', async () => {
    const { ada, auth } = await setup();
    expect((await put(auth, body([ada.id], { rotationHours: 0.01 }))).status).toBe(200);
    expect((await put(auth, body([ada.id], { rotationHours: 8760 }))).status).toBe(200);
    const z = await put(auth, body([ada.id], { startDate: '2026-01-01T09:00:00Z' }));
    const offset = await put(auth, body([ada.id], { startDate: '2026-01-01T14:30:00+05:30' }));
    expect(z.status).toBe(200);
    expect(offset.status).toBe(200);
    expect(new Date(z.body.startDate).getTime()).toBe(Date.parse('2026-01-01T09:00:00Z'));
    expect(new Date(offset.body.startDate).getTime()).toBe(Date.parse('2026-01-01T09:00:00Z'));
  });

  it('returns the new schedule from the PUT itself, on create and on replace', async () => {
    const { ada, grace, auth } = await setup();
    const first = await put(auth, body([ada.id], { rotationHours: 12, startDate: '2026-01-01T09:00:00Z' }));
    expect(first.status).toBe(200);
    expect(first.body.members).toEqual([ada.id]);
    expect(first.body.rotationHours).toBe(12);
    expect(new Date(first.body.startDate).getTime()).toBe(Date.parse('2026-01-01T09:00:00Z'));

    const second = await put(auth, body([grace.id, ada.id], { rotationHours: 6, startDate: '2026-02-01T00:00:00Z' }));
    expect(second.status).toBe(200);
    expect(second.body.members).toEqual([grace.id, ada.id]);
    expect(second.body.rotationHours).toBe(6);
    expect(new Date(second.body.startDate).getTime()).toBe(Date.parse('2026-02-01T00:00:00Z'));
  });

  it('PUT then GET returns the schedule and the current on-call member; a replace keeps one document', async () => {
    const { ada, grace, auth } = await setup();
    const start = new Date(Date.now() - H).toISOString();
    await put(auth, body([ada.id], { rotationHours: 24, startDate: start }));
    await put(auth, body([grace.id, ada.id], { rotationHours: 24, startDate: start }));

    const res = await get(auth);
    expect(res.status).toBe(200);
    expect(res.body.schedule.members).toEqual([grace.id, ada.id]);
    expect(res.body.onCall).toEqual({ id: grace.id, name: 'Grace', email: 'grace@example.com' });
    expect(await Schedule.countDocuments()).toBe(1);
  });

  it('returns a null schedule and null on-call member when none is set', async () => {
    const { auth } = await setup();
    const res = await get(auth);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ schedule: null, onCall: null });
  });

  it('returns a null on-call member before the schedule starts', async () => {
    const { ada, auth } = await setup();
    await put(auth, body([ada.id], { startDate: new Date(Date.now() + H).toISOString() }));
    const res = await get(auth);
    expect(res.body.schedule === null).toBe(false);
    expect(res.body.onCall).toBe(null);
  });

  it('only reads the schedule with the default key', async () => {
    const { ada, auth } = await setup();
    await Schedule.create({ key: 'other', members: [ada.id], rotationHours: 24, startDate: new Date(Date.now() - H) });
    expect((await get(auth)).body).toEqual({ schedule: null, onCall: null });

    await put(auth, body([ada.id], { rotationHours: 24, startDate: new Date(Date.now() - H).toISOString() }));
    const res = await get(auth);
    expect(res.body.schedule.key).toBe('default');
    expect(await Schedule.countDocuments()).toBe(2);
  });

  it('retries once when a concurrent first PUT loses the unique-key race', async () => {
    const { ada, auth } = await setup();
    const original = Schedule.findOneAndUpdate.bind(Schedule);
    let calls = 0;
    const stub = mock.method(Schedule, 'findOneAndUpdate', (...args) => {
      calls += 1;
      if (calls === 1) return Promise.reject(Object.assign(new Error('E11000 duplicate key'), { code: 11000 }));
      return original(...args);
    });
    let res;
    try {
      res = await put(auth, body([ada.id], { rotationHours: 6 }));
    } finally {
      stub.mock.restore();
    }
    expect(res.status).toBe(200);
    expect(res.body.rotationHours).toBe(6);
    expect(calls).toBe(2);
    expect(await Schedule.countDocuments()).toBe(1);
  });

  it('does not retry more than once', async () => {
    const { ada, auth } = await setup();
    let calls = 0;
    const stub = mock.method(Schedule, 'findOneAndUpdate', () => {
      calls += 1;
      return Promise.reject(Object.assign(new Error('E11000 duplicate key'), { code: 11000 }));
    });
    let res;
    try {
      res = await put(auth, body([ada.id]));
    } finally {
      stub.mock.restore();
    }
    expect(res.status).toBe(409);
    expect(calls).toBe(2);
  });

  it('survives two real parallel first PUTs', async () => {
    const { ada, grace, auth } = await setup();
    const [a, b] = await Promise.all([
      put(auth, body([ada.id], { rotationHours: 6 })),
      put(auth, body([grace.id], { rotationHours: 12 })),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    const docs = await Schedule.find();
    expect(docs.length).toBe(1);
    expect([6, 12].includes(docs[0].rotationHours)).toBe(true);
  });
});

describe('on-call assignment in processAlert', () => {
  const firing = (name = 'HighCPU') => ({ status: 'firing', labels: { alertname: name, service: 'payments', severity: 'critical' } });
  // 24h rotation that started one hour ago: members[0] stays on call for the next 23 hours,
  // so a handover cannot fall in the middle of a test.
  const makeSchedule = (members, over = {}) =>
    Schedule.create({ members, rotationHours: 24, startDate: new Date(Date.now() - H), ...over });
  const oid = () => new mongoose.Types.ObjectId();

  it('assigns a new incident to the current on-call member', async () => {
    const [a, b] = [oid(), oid()];
    await makeSchedule([a, b]);
    const { action, incident } = await svc.processAlert(firing());
    expect(action).toBe('created');
    expect(String(incident.assignedTo)).toBe(String(a));
    expect(String((await Incident.findById(incident._id)).assignedTo)).toBe(String(a));
  });

  it('ignores a schedule stored under another key', async () => {
    const [a, b] = [oid(), oid()];
    await makeSchedule([b], { key: 'other' });
    await makeSchedule([a]);
    const { incident } = await svc.processAlert(firing());
    expect(String(incident.assignedTo)).toBe(String(a));
  });

  it('leaves the incident unassigned when there is no schedule', async () => {
    const { action, incident } = await svc.processAlert(firing());
    expect(action).toBe('created');
    expect(incident.assignedTo).toBe(null);
  });

  it('leaves the incident unassigned when nobody is on call yet', async () => {
    await makeSchedule([oid()], { startDate: new Date(Date.now() + H) });
    const { incident } = await svc.processAlert(firing());
    expect(incident.assignedTo).toBe(null);
  });

  it('still creates the incident when the schedule lookup throws', async () => {
    const logged = silenceErrors();
    const lookup = mock.method(Schedule, 'findOne', () => { throw new Error('db down'); });
    let result;
    try {
      result = await svc.processAlert(firing());
    } finally {
      lookup.mock.restore();
      logged.mock.restore();
    }
    expect(result.action).toBe('created');
    expect(result.incident.assignedTo).toBe(null);
    expect(await Incident.countDocuments()).toBe(1);
  });

  it('does not swallow a failure of Incident.create', async () => {
    const create = mock.method(Incident, 'create', async () => { throw new Error('create failed'); });
    let error;
    try {
      await svc.processAlert(firing());
    } catch (err) {
      error = err;
    } finally {
      create.mock.restore();
    }
    expect(error === undefined).toBe(false);
    expect(error.message).toBe('create failed');
  });

  it('keeps the original assignee when a deduplicated alert arrives after the schedule changed', async () => {
    const [a, b] = [oid(), oid()];
    await makeSchedule([a]);
    const created = await svc.processAlert(firing());
    expect(String(created.incident.assignedTo)).toBe(String(a));

    await Schedule.updateOne({ key: 'default' }, { members: [b] });
    const dup = await svc.processAlert(firing());
    expect(dup.action).toBe('deduplicated');
    expect(String(dup.incident.assignedTo)).toBe(String(a));
    expect(String((await Incident.findById(created.incident._id)).assignedTo)).toBe(String(a));
  });
});

describe('roles', () => {
  const register = async (name, email) => {
    const res = await request(app).post('/api/auth/register').send({ name, email, password: 'password123' });
    return { token: res.body.token, id: res.body.user.id, user: res.body.user };
  };
  const as = (u) => ({ Authorization: `Bearer ${u.token}` });
  const put = (u, members) =>
    request(app).put('/api/oncall').set(as(u)).send({ members, rotationHours: 12, startDate: '2026-01-01T09:00:00Z' });

  it('registration only creates members, whatever the order or email', async () => {
    const a = await register('First', 'first@example.com');
    const b = await register('Admin', 'admin@example.com');
    expect(a.user.role).toBe('member');
    expect(b.user.role).toBe('member');
  });

  it('a member gets 403 on PUT, the schedule stays unchanged, and GET still works', async () => {
    const m = await register('Mia', 'mia@example.com');
    const res = await put(m, [m.id]);
    expect(res.status).toBe(403);
    expect(await Schedule.countDocuments()).toBe(0);
    expect((await request(app).get('/api/oncall').set(as(m))).status).toBe(200);
  });

  it('an admin can PUT', async () => {
    const a = await register('Ada', 'ada@example.com');
    await User.updateOne({ _id: a.id }, { role: 'admin' });
    expect((await put(a, [a.id])).status).toBe(200);
  });

  it('demotion applies to a still-valid token on the next request', async () => {
    const a = await register('Ada', 'ada@example.com');
    await User.updateOne({ _id: a.id }, { role: 'admin' });
    expect((await put(a, [a.id])).status).toBe(200);
    await User.updateOne({ _id: a.id }, { role: 'member' });
    expect((await put(a, [a.id])).status).toBe(403);
  });

  it('promotion applies to the same token on the next request', async () => {
    const a = await register('Ada', 'ada@example.com');
    expect((await put(a, [a.id])).status).toBe(403);
    await User.updateOne({ _id: a.id }, { role: 'admin' });
    expect((await put(a, [a.id])).status).toBe(200);
  });

  it('a token for a deleted user gets 401 on PUT', async () => {
    const a = await register('Ada', 'ada@example.com');
    await User.deleteOne({ _id: a.id });
    expect((await put(a, [a.id])).status).toBe(401);
  });

  it('login returns the stored role', async () => {
    const a = await register('Ada', 'ada@example.com');
    await User.updateOne({ _id: a.id }, { role: 'admin' });
    const res = await request(app).post('/api/auth/login').send({ email: 'ada@example.com', password: 'password123' });
    expect(res.body.user.role).toBe('admin');
  });
});

describe('set-role script', () => {
  const run = (args, mongoUri) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, ['scripts/set-role.js', ...args], {
        cwd: SERVER_DIR,
        env: { ...process.env, MONGO_URI: mongoUri },
      });
      let stderr = '';
      let stdout = '';
      child.stdout.on('data', (d) => { stdout += d; });
      child.stderr.on('data', (d) => { stderr += d; });
      // A hung process must fail the test, not the whole run.
      const timer = setTimeout(() => { child.kill(); resolve({ code: 'timeout', stdout, stderr }); }, 15000);
      child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    });

  const dbUri = () => mongod.getUri('set-role-test');
  const seed = () =>
    mongoose.connection.useDb('set-role-test').collection('users').insertOne({
      name: 'Ada', email: 'ada@example.com', passwordHash: 'x', role: 'member',
    });
  const roleOf = async () =>
    (await mongoose.connection.useDb('set-role-test').collection('users').findOne({ email: 'ada@example.com' })).role;
  afterEach(async () => { await mongoose.connection.useDb('set-role-test').collection('users').deleteMany({}); });

  it('promotes and demotes an existing user and exits 0', { timeout: 20000 }, async () => {
    await seed();
    const up = await run(['ada@example.com', 'admin'], dbUri());
    expect(up.code).toBe(0);
    expect(await roleOf()).toBe('admin');
    const down = await run(['ada@example.com', 'member'], dbUri());
    expect(down.code).toBe(0);
    expect(await roleOf()).toBe('member');
  });

  it('finds the user whatever the case and surrounding spaces of the email', { timeout: 20000 }, async () => {
    await seed();
    const res = await run([' ADA@Example.com ', 'admin'], dbUri());
    expect(res.code).toBe(0);
    expect(await roleOf()).toBe('admin');
  });

  const failures = {
    'unknown email': [['nobody@example.com', 'admin'], () => dbUri()],
    'invalid role': [['ada@example.com', 'root'], () => dbUri()],
    'missing email': [[], () => dbUri()],
    'missing role': [['ada@example.com'], () => dbUri()],
    'unreachable database': [
      ['ada@example.com', 'admin'],
      async () => {
        const srv = net.createServer();
        await new Promise((r) => srv.listen(0, '127.0.0.1', r));
        const { port } = srv.address();
        await new Promise((r) => srv.close(r));
        return `mongodb://127.0.0.1:${port}/x?serverSelectionTimeoutMS=500`;
      },
    ],
  };
  for (const [name, [args, uri]] of Object.entries(failures)) {
    it(`exits non-zero, explains itself and terminates: ${name}`, { timeout: 20000 }, async () => {
      await seed();
      const res = await run(args, await uri());
      expect(res.code === 'timeout').toBe(false);
      expect(res.code === 0).toBe(false);
      expect(res.stderr.length > 0).toBe(true);
      expect(await roleOf()).toBe('member');
    });
  }
});
