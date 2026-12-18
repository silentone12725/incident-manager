const { describe, it } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { expect } = require('./helpers');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');
const lines = (t) => t.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');

describe('compose files', () => {
  const base = lines(read('docker-compose.yml'));
  const prod = lines(read('docker-compose.prod.yml'));
  it('base file is the demo', () => {
    expect(base.includes('NODE_ENV: production')).toBe(false);
    expect(base.includes('${JWT_SECRET:-change-me}')).toBe(true);
    expect(base.includes('${WEBHOOK_API_KEY:-change-me-too}')).toBe(true);
  });
  it('prod override requires secrets and TRUST_PROXY and has no demo values', () => {
    expect(prod.includes('NODE_ENV: production')).toBe(true);
    expect(prod.includes('${JWT_SECRET:?')).toBe(true);
    expect(prod.includes('${WEBHOOK_API_KEY:?')).toBe(true);
    expect(prod.includes('TRUST_PROXY: ${TRUST_PROXY:?')).toBe(true);
    expect(prod.includes('change-me')).toBe(false);
    expect(prod.includes('REGISTRATION_ENABLED: ${REGISTRATION_ENABLED:-}')).toBe(true);
  });
});
