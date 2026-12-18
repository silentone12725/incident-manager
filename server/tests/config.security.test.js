const { describe, it } = require('node:test');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { expect } = require('./helpers');
const { positiveInteger, parseTrustProxy } = require('../src/configParsers');

const CONFIG = path.join(__dirname, '..', 'src', 'config.js');
// Loaded in a child from an empty directory so a real .env cannot leak in.
const load = (env) => {
  const r = spawnSync(process.execPath, ['-e', `const c=require(${JSON.stringify(CONFIG)});console.log(JSON.stringify(c))`], {
    cwd: os.tmpdir(),
    env: { PATH: process.env.PATH, ...env },
    encoding: 'utf8',
  });
  return { ok: r.status === 0, cfg: r.status === 0 ? JSON.parse(r.stdout.trim().split('\n').pop()) : null, stderr: r.stderr };
};
const prodEnv = { NODE_ENV: 'production', JWT_SECRET: 'a-real-secret', WEBHOOK_API_KEY: 'a-real-key' };

describe('positiveInteger', () => {
  it('falls back for anything but a whole positive number', () => {
    for (const bad of ['20oops', '0', '-1', '1.5', '', undefined, '1e1']) expect(positiveInteger(bad, 7)).toBe(7);
    expect(positiveInteger('25', 7)).toBe(25);
    expect(positiveInteger(' 25 ', 7)).toBe(25);
  });
});

describe('TRUST_PROXY parsing', () => {
  it('no trust for unset, empty, false, 0; hop counts for integers', () => {
    for (const v of [undefined, '', 'false', '0', ' FALSE ']) expect(parseTrustProxy(v)).toBe(0);
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('2')).toBe(2);
    expect(parseTrustProxy(' 1 ')).toBe(1);
  });
  it('throws for true, negatives, fractions and words', () => {
    for (const v of ['true', '-1', '1.5', 'abc', 'loopback', '1e1']) {
      let threw = false;
      try { parseTrustProxy(v); } catch { threw = true; }
      expect(threw).toBe(true);
    }
  });
});

describe('REGISTRATION_ENABLED', () => {
  it('unset or empty: on outside production, off in production', () => {
    for (const v of [undefined, '']) {
      const env = v === undefined ? {} : { REGISTRATION_ENABLED: v };
      expect(load(env).cfg.registrationEnabled).toBe(true);
      expect(load({ ...prodEnv, TRUST_PROXY: '1', ...env }).cfg.registrationEnabled).toBe(false);
    }
  });
  it('true and false are honoured in any case, with spaces', () => {
    expect(load({ REGISTRATION_ENABLED: ' FALSE ' }).cfg.registrationEnabled).toBe(false);
    expect(load({ ...prodEnv, TRUST_PROXY: '1', REGISTRATION_ENABLED: ' True ' }).cfg.registrationEnabled).toBe(true);
  });
  it('any other value stops config loading', () => {
    for (const v of ['yes', '1']) expect(load({ ...prodEnv, TRUST_PROXY: '1', REGISTRATION_ENABLED: v }).ok).toBe(false);
  });
  it('the production secret guard still throws', () => {
    expect(load({ NODE_ENV: 'production', TRUST_PROXY: '1' }).ok).toBe(false);
    expect(load({ ...prodEnv, TRUST_PROXY: '1', JWT_SECRET: 'change-me' }).ok).toBe(false);
  });
});

describe('production proxy warning', () => {
  const warned = (env) => load(env).stderr.includes('TRUST_PROXY is not set');
  it('warns once in production when proxy trust is off', () => {
    for (const v of [undefined, '', 'false', '0']) {
      const r = load({ ...prodEnv, ...(v === undefined ? {} : { TRUST_PROXY: v }) });
      expect(r.ok).toBe(true);
      expect(r.stderr.split('TRUST_PROXY is not set').length - 1).toBe(1);
    }
  });
  it('is silent with 1 or 2, and outside production', () => {
    expect(warned({ ...prodEnv, TRUST_PROXY: '1' })).toBe(false);
    expect(warned({ ...prodEnv, TRUST_PROXY: '2' })).toBe(false);
    expect(warned({})).toBe(false);
  });
});
