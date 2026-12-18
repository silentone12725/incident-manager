const { describe, it, beforeEach, afterEach } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { expect } = require('./helpers');

// config.js calls dotenv.config() on load. A stub keeps a developer's server/.env
// out of these tests, so "unset" really means the documented default. The isolation
// itself is tested at the bottom, with a throwaway .env in a temp directory.
const dotenvPath = require.resolve('dotenv');
const configPath = require.resolve('../src/config');
const realDotenv = require.cache[dotenvPath];
const original = {
  ESCALATION_MINUTES: process.env.ESCALATION_MINUTES,
  ESCALATION_CHECK_SECONDS: process.env.ESCALATION_CHECK_SECONDS,
};

function load(name, value, { stub = true } = {}) {
  if (stub) require.cache[dotenvPath] = { id: dotenvPath, filename: dotenvPath, loaded: true, exports: { config() {} } };
  else delete require.cache[dotenvPath];
  delete require.cache[configPath];
  for (const k of Object.keys(original)) delete process.env[k];
  if (value !== undefined) process.env[name] = value;
  return require('../src/config');
}

afterEach(() => {
  for (const [k, v] of Object.entries(original)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  if (realDotenv) require.cache[dotenvPath] = realDotenv;
  else delete require.cache[dotenvPath];
  delete require.cache[configPath];
});

const settings = [
  { env: 'ESCALATION_MINUTES', key: 'escalationMinutes', fallback: 15, valid: [['30', 30], [' 30 ', 30], ['1.5', 1.5], ['0.05', 0.05], ['0.001', 0.001]] },
  { env: 'ESCALATION_CHECK_SECONDS', key: 'escalationCheckSeconds', fallback: 60, valid: [['30', 30], [' 30 ', 30], ['1', 1], ['1.5', 1.5]] },
];

const invalid = [
  ['unset', undefined], ['empty', ''], ['spaces only', '   '],
  ['15oops', '15oops'], ['30oops', '30oops'], ['1.5e1x', '1.5e1x'], ['abc', 'abc'], ['NaN', 'NaN'], ['Infinity', 'Infinity'],
  ['0', '0'], ['-5', '-5'], ['+5', '+5'], ['0x10', '0x10'], ['0b10', '0b10'],
  ['1e1', '1e1'], ['1_0', '1_0'], ['.5', '.5'], ['5.', '5.'],
];

for (const { env, key, fallback, valid } of settings) {
  describe(env, () => {
    for (const [label, value] of invalid) {
      it(`falls back to ${fallback} for ${label}`, () => {
        expect(load(env, value)[key]).toBe(fallback);
      });
    }
    for (const [value, expected] of valid) {
      it(`accepts ${JSON.stringify(value)}`, () => {
        expect(load(env, value)[key]).toBe(expected);
      });
    }
  });
}

describe('minimum check interval', () => {
  for (const value of ['0.5', '0.001']) {
    it(`ESCALATION_CHECK_SECONDS=${value} falls back to 60`, () => {
      expect(load('ESCALATION_CHECK_SECONDS', value).escalationCheckSeconds).toBe(60);
    });
  }
});

describe('.env isolation', () => {
  // dotenv reads ./.env from the working directory, so a temp directory with a
  // .env that sets both values stands in for a developer's server/.env.
  const cwd = process.cwd();
  let dir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'config-env-'));
    fs.writeFileSync(path.join(dir, '.env'), 'ESCALATION_MINUTES=99\nESCALATION_CHECK_SECONDS=99\n');
    process.chdir(dir);
  });
  afterEach(() => {
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('control: without the stub, a .env in the working directory is read', () => {
    const cfg = load('ESCALATION_MINUTES', undefined, { stub: false });
    expect(cfg.escalationMinutes).toBe(99);
    expect(cfg.escalationCheckSeconds).toBe(99);
  });

  it('with the stub, the same .env is ignored and unset gives the defaults', () => {
    const cfg = load('ESCALATION_MINUTES', undefined);
    expect(cfg.escalationMinutes).toBe(15);
    expect(cfg.escalationCheckSeconds).toBe(60);
  });
});
