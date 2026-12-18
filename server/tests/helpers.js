// Tiny expect() so tests read naturally without a test framework dependency.
const assert = require('node:assert/strict');
const request = require('supertest');

function expect(actual) {
  return {
    toBe: (v) => assert.equal(actual, v),
    toEqual: (v) => assert.deepEqual(actual, v),
    not: { toBeNull: () => assert.notEqual(actual, null) },
  };
}

// Register, then get a bearer token. Returns { token, id, user }.
async function registerAndLogin(app, name, email, password = 'password123') {
  await request(app).post('/api/auth/register').send({ name, email, password });
  const res = await request(app).post('/api/auth/token').send({ email, password });
  return { token: res.body.token, id: res.body.user.id, user: res.body.user };
}

module.exports = { expect, registerAndLogin };
