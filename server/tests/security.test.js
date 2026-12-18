const { describe, it, before, after, afterEach, mock } = require('node:test');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { expect, registerAndLogin } = require('./helpers');
const app = require('../src/app');
const config = require('../src/config');
const User = require('../src/models/User');
const Incident = require('../src/models/Incident');
const { BCRYPT_COST, DUMMY_HASH } = require('../src/services/passwords');

const SERVER_DIR = path.join(__dirname, '..');
const CSRF = { 'X-Requested-With': 'incident-manager' };
const bearer = (t) => ({ Authorization: `Bearer ${t}` });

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

const cookieOf = (res) => (res.headers['set-cookie'] || []).find((c) => c.startsWith('im_session='));
const loginCookie = async (email = 'ada@example.com', password = 'password123') => {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  return cookieOf(res).split(';')[0];
};
const mkAdmin = async (name, email) => {
  const u = await registerAndLogin(app, name, email);
  await User.updateOne({ _id: u.id }, { role: 'admin' });
  return u;
};
const putSchedule = (token, ids) => request(app).put('/api/oncall').set(bearer(token)).send({ members: ids, rotationHours: 8, startDate: '2026-01-01T00:00:00.000Z' });

function runScript(script, args, { mongoUri, env = {} }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [`scripts/${script}.js`, ...args], {
      cwd: SERVER_DIR,
      env: { ...process.env, MONGO_URI: mongoUri, ...env },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => { child.kill(); resolve({ code: 'timeout', stdout, stderr }); }, 15000);
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}
const setRole = (email, role) => runScript('set-role', [email, role], { mongoUri: mongod.getUri() });

describe('cookie session', () => {
  it('login sets an httpOnly SameSite=Strict Path=/api cookie and no token in the body', async () => {
    await registerAndLogin(app, 'Ada', 'ada@example.com');
    const res = await request(app).post('/api/auth/login').send({ email: 'ada@example.com', password: 'password123' });
    expect(res.status).toBe(200);
    const c = cookieOf(res);
    expect(/HttpOnly/i.test(c)).toBe(true);
    expect(/SameSite=Strict/i.test(c)).toBe(true);
    expect(/Path=\/api/.test(c)).toBe(true);
    expect(/Secure/i.test(c)).toBe(false);
    expect(res.body.token === undefined).toBe(true);
    expect(res.body.user.email).toBe('ada@example.com');
  });

  it('is Secure in production, for login and for the clearing cookie on logout', async () => {
    await registerAndLogin(app, 'Ada', 'ada@example.com');
    const before = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const login = await request(app).post('/api/auth/login').send({ email: 'ada@example.com', password: 'password123' });
      expect(/Secure/i.test(cookieOf(login))).toBe(true);
      const out = await request(app).post('/api/auth/logout');
      expect(/Secure/i.test(cookieOf(out))).toBe(true);
    } finally {
      if (before === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = before;
    }
  });

  it('/token returns a token and sets no cookie', async () => {
    await registerAndLogin(app, 'Ada', 'ada@example.com');
    const res = await request(app).post('/api/auth/token').send({ email: 'ada@example.com', password: 'password123' });
    expect(typeof res.body.token).toBe('string');
    expect(cookieOf(res) === undefined).toBe(true);
  });

  it('cookie GET works; cookie POST needs the CSRF header; Bearer POST does not', async () => {
    const u = await registerAndLogin(app, 'Ada', 'ada@example.com');
    const cookie = await loginCookie();
    expect((await request(app).get('/api/incidents').set('Cookie', cookie)).status).toBe(200);
    const body = { service: 's', severity: 'low', title: 't' };
    const noHeader = await request(app).post('/api/incidents/000000000000000000000000/ack').set('Cookie', cookie);
    expect(noHeader.status).toBe(403);
    const withHeader = await request(app).post('/api/incidents/000000000000000000000000/ack').set('Cookie', cookie).set(CSRF);
    expect(withHeader.status === 403).toBe(false);
    const viaBearer = await request(app).post('/api/incidents/000000000000000000000000/ack').set(bearer(u.token));
    expect(viaBearer.status === 403).toBe(false);
    void body;
  });

  it('logout clears the cookie with the same name and path, and ends the session', async () => {
    await registerAndLogin(app, 'Ada', 'ada@example.com');
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: 'ada@example.com', password: 'password123' });
    expect((await agent.get('/api/auth/me')).status).toBe(200);
    const out = await agent.post('/api/auth/logout');
    expect(out.status).toBe(204);
    const c = cookieOf(out);
    expect(/Path=\/api/.test(c)).toBe(true);
    expect(new Date(/Expires=([^;]+)/.exec(c)[1]).getTime() < Date.now()).toBe(true);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });

  it('logout always clears: no cookie, garbage cookie, expired token, deleted user', async () => {
    const u = await registerAndLogin(app, 'Ada', 'ada@example.com');
    const expired = jwt.sign({ sub: u.id, tv: 0 }, config.jwtSecret, { expiresIn: -10 });
    const live = jwt.sign({ sub: u.id, tv: 0 }, config.jwtSecret);
    await User.deleteOne({ _id: u.id });
    for (const cookie of [undefined, 'im_session=garbage', `im_session=${expired}`, `im_session=${live}`]) {
      const req = request(app).post('/api/auth/logout');
      if (cookie) req.set('Cookie', cookie);
      const res = await req;
      expect(res.status).toBe(204);
      expect(cookieOf(res) !== undefined).toBe(true);
    }
  });
});

describe('token lifecycle', () => {
  it('a deleted user token gets 401', async () => {
    const u = await registerAndLogin(app, 'Ada', 'ada@example.com');
    await User.deleteOne({ _id: u.id });
    expect((await request(app).get('/api/incidents').set(bearer(u.token))).status).toBe(401);
  });

  it('a directly demoted admin loses admin rights on the same token', async () => {
    const a = await mkAdmin('Ada', 'ada@example.com');
    expect((await putSchedule(a.token, [a.id])).status).toBe(200);
    await User.updateOne({ _id: a.id }, { role: 'member' });
    expect((await putSchedule(a.token, [a.id])).status).toBe(403);
  });

  it('KNOWN LIMITATION: direct role edits do not bump tokenVersion', async () => {
    const m = await registerAndLogin(app, 'Mia', 'mia@example.com');
    await User.updateOne({ _id: m.id }, { role: 'admin' });
    expect((await putSchedule(m.token, [m.id])).status).toBe(200); // old token is admin at once
    expect((await User.findById(m.id)).tokenVersion).toBe(0);
    await User.updateOne({ _id: m.id }, { role: 'member' });
    expect((await request(app).get('/api/incidents').set(bearer(m.token))).status).toBe(200); // old token still reads
  });

  it('set-role demotion invalidates the old bearer token and cookie; a new login is a plain member', async () => {
    const a = await mkAdmin('Ada', 'ada@example.com');
    const cookie = await loginCookie();
    const res = await setRole('ada@example.com', 'member');
    expect(res.code).toBe(0);
    expect((await request(app).get('/api/incidents').set(bearer(a.token))).status).toBe(401);
    expect((await request(app).get('/api/incidents').set('Cookie', cookie)).status).toBe(401);
    const fresh = await registerAndLoginAgain();
    expect((await putSchedule(fresh, [a.id])).status).toBe(403);
    async function registerAndLoginAgain() {
      return (await request(app).post('/api/auth/token').send({ email: 'ada@example.com', password: 'password123' })).body.token;
    }
  });

  it('set-role promotion invalidates the old token', async () => {
    const m = await registerAndLogin(app, 'Mia', 'mia@example.com');
    expect((await setRole('mia@example.com', 'admin')).code).toBe(0);
    expect((await request(app).get('/api/incidents').set(bearer(m.token))).status).toBe(401);
  });

  it('set-role with the role the user already has changes nothing', async () => {
    const m = await registerAndLogin(app, 'Mia', 'mia@example.com');
    const res = await setRole('mia@example.com', 'member');
    expect(res.code).toBe(0);
    expect((await User.findById(m.id)).tokenVersion).toBe(0);
    expect((await request(app).get('/api/incidents').set(bearer(m.token))).status).toBe(200);
  });

  it('legacy documents with no role and no tokenVersion', async () => {
    const hash = bcrypt.hashSync('password123', 10);
    const col = mongoose.connection.collection('users');
    await col.insertOne({ name: 'Old', email: 'old@example.com', passwordHash: hash });
    const token = (await request(app).post('/api/auth/token').send({ email: 'old@example.com', password: 'password123' })).body.token;
    expect((await request(app).get('/api/incidents').set(bearer(token))).status).toBe(200);
    expect((await setRole('old@example.com', 'member')).code).toBe(0);
    expect((await col.findOne({ email: 'old@example.com' })).tokenVersion === undefined).toBe(true);
    expect((await request(app).get('/api/incidents').set(bearer(token))).status).toBe(200);
    expect((await setRole('old@example.com', 'admin')).code).toBe(0);
    const doc = await col.findOne({ email: 'old@example.com' });
    expect(doc.role).toBe('admin');
    expect(doc.tokenVersion).toBe(1);
    expect((await request(app).get('/api/incidents').set(bearer(token))).status).toBe(401);
  });

  it('tv claim: missing counts as 0, wrong is rejected', async () => {
    const u = await registerAndLogin(app, 'Ada', 'ada@example.com');
    const get = (t) => request(app).get('/api/incidents').set(bearer(t));
    expect((await get(jwt.sign({ sub: u.id }, config.jwtSecret))).status).toBe(200);
    expect((await get(jwt.sign({ sub: u.id, tv: 5 }, config.jwtSecret))).status).toBe(401);
    await User.updateOne({ _id: u.id }, { $inc: { tokenVersion: 1 } });
    expect((await get(jwt.sign({ sub: u.id }, config.jwtSecret))).status).toBe(401);
  });
});

describe('create-admin script', () => {
  const run = (args, env = { ADMIN_PASSWORD: 'longenough1' }, mongoUri = mongod.getUri()) =>
    runScript('create-admin', args, { mongoUri, env: { ADMIN_PASSWORD: '', ...env } });

  it('creates an admin who can log in and pass the admin check', async () => {
    const res = await run([' Boss@Example.com ', 'The', 'Boss']);
    expect(res.code).toBe(0);
    const u = await User.findOne({ email: 'boss@example.com' });
    expect(u.role).toBe('admin');
    expect(u.tokenVersion).toBe(0);
    expect(bcrypt.getRounds(u.passwordHash)).toBe(BCRYPT_COST);
    expect(u.name).toBe('The Boss');
    const token = (await request(app).post('/api/auth/token').send({ email: 'boss@example.com', password: 'longenough1' })).body.token;
    expect((await putSchedule(token, [u.id])).status).toBe(200);
    expect((res.stdout + res.stderr).includes('longenough1')).toBe(false);
  });

  const failures = {
    'existing email': async () => { await User.create({ name: 'A', email: 'a@example.com', passwordHash: 'x' }); return [['a@example.com', 'A'], undefined]; },
    'missing email': async () => [[], undefined],
    'missing name': async () => [['a@example.com'], undefined],
    'missing ADMIN_PASSWORD': async () => [['a@example.com', 'A'], { ADMIN_PASSWORD: '' }],
    '7-character password': async () => [['a@example.com', 'A'], { ADMIN_PASSWORD: 'abcdefg' }],
    'unreachable database': async () => {
      const srv = net.createServer();
      await new Promise((r) => srv.listen(0, '127.0.0.1', r));
      const { port } = srv.address();
      await new Promise((r) => srv.close(r));
      return [['a@example.com', 'A'], undefined, `mongodb://127.0.0.1:${port}/x?serverSelectionTimeoutMS=500`];
    },
  };
  for (const [name, setup] of Object.entries(failures)) {
    it(`exits non-zero, explains itself and creates nothing: ${name}`, { timeout: 20000 }, async () => {
      const [args, env, uri] = await setup();
      const before = await User.countDocuments();
      const res = await run(args, env, uri);
      expect(res.code === 'timeout').toBe(false);
      expect(res.code === 0).toBe(false);
      expect(res.stderr.length > 0).toBe(true);
      expect((res.stdout + res.stderr).includes('abcdefg')).toBe(false);
      expect(await User.countDocuments()).toBe(before);
    });
  }
});

describe('register and enumeration', () => {
  it('returns the identical status and body for a new and a taken email, never a token', async () => {
    const send = (body) => request(app).post('/api/auth/register').send(body);
    const a = await send({ name: 'Ada', email: 'ada@example.com', password: 'password123' });
    const b = await send({ name: 'Eve', email: 'ada@example.com', password: 'otherpass123' });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(JSON.stringify(a.body)).toBe(JSON.stringify(b.body));
    expect(a.body.token === undefined).toBe(true);
    expect((await send({ name: '', email: 'nope', password: '1' })).status).toBe(400);
    expect(await User.countDocuments()).toBe(1);
  });

  it('KNOWN LIMITATION: the register-then-login flow still reveals whether an address exists', async () => {
    await registerAndLogin(app, 'Ada', 'ada@example.com');
    const probe = async (email) => {
      await request(app).post('/api/auth/register').send({ name: 'P', email, password: 'attackerpass1' });
      return (await request(app).post('/api/auth/token').send({ email, password: 'attackerpass1' })).status;
    };
    expect(await probe('new@example.com')).toBe(200);
    expect(await probe('ada@example.com')).toBe(401);
    expect((await request(app).post('/api/auth/token').send({ email: 'ada@example.com', password: 'password123' })).status).toBe(200);
  });
});

describe('login timing hygiene', () => {
  it('an unknown email still runs a bcrypt compare', async () => {
    const spy = mock.method(bcrypt, 'compare');
    try {
      const res = await request(app).post('/api/auth/login').send({ email: 'ghost@example.com', password: 'password123' });
      expect(res.status).toBe(401);
      expect(spy.mock.callCount()).toBe(1);
    } finally {
      spy.mock.restore();
    }
  });

  it('the dummy hash cost equals BCRYPT_COST and the cost of a real registration', async () => {
    const u = await registerAndLogin(app, 'Ada', 'ada@example.com');
    const stored = (await User.findById(u.id)).passwordHash;
    expect(bcrypt.getRounds(DUMMY_HASH)).toBe(BCRYPT_COST);
    expect(bcrypt.getRounds(stored)).toBe(BCRYPT_COST);
  });

  it('hashes at the legacy cost 10 and at another cost both log in', async () => {
    await User.create({ name: 'A', email: 'a@example.com', passwordHash: bcrypt.hashSync('password123', 10) });
    await User.create({ name: 'B', email: 'b@example.com', passwordHash: bcrypt.hashSync('password123', 12) });
    for (const email of ['a@example.com', 'b@example.com']) {
      expect((await request(app).post('/api/auth/token').send({ email, password: 'password123' })).status).toBe(200);
    }
  });

  it('KNOWN LIMITATION: a stored hash with a different cost does different work than the dummy', async () => {
    expect(bcrypt.getRounds(bcrypt.hashSync('x', 12)) !== bcrypt.getRounds(DUMMY_HASH)).toBe(true);
  });
});

describe('headers, CORS and status page', () => {
  it('sends helmet headers, no x-powered-by and no CORS headers by default', async () => {
    const res = await request(app).get('/api/health').set('Origin', 'https://evil.example');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by'] === undefined).toBe(true);
    expect(res.headers['access-control-allow-origin'] === undefined).toBe(true);
  });

  it('status exposes only service and state', async () => {
    await Incident.create({ service: 'payments', severity: 'critical', title: 'Secret database outage', fingerprint: 'f1', status: 'triggered' });
    const res = await request(app).get('/api/status');
    expect(res.status).toBe(200);
    expect(JSON.stringify(Object.keys(res.body).sort())).toBe(JSON.stringify(['operational', 'services']));
    expect(res.body.operational).toBe(false);
    expect(JSON.stringify(res.body.services)).toBe(JSON.stringify([{ service: 'payments', state: 'outage' }]));
    const text = JSON.stringify(res.body);
    for (const bad of ['title', 'severity', 'status', 'since', 'firstAlertAt', 'Secret']) expect(text.includes(bad)).toBe(false);
    expect(/\d{4}-\d{2}-\d{2}/.test(text)).toBe(false);
  });
});
