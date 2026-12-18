process.env.CORS_ORIGIN = 'https://allowed.example, https://other.example';
const { it } = require('node:test');
const request = require('supertest');
const { expect } = require('./helpers');
const app = require('../src/app');

it('echoes an allowed origin and not another, without credentials', async () => {
  const ok = await request(app).get('/api/health').set('Origin', 'https://allowed.example');
  expect(ok.headers['access-control-allow-origin']).toBe('https://allowed.example');
  expect(ok.headers['access-control-allow-credentials'] === undefined).toBe(true);
  const no = await request(app).get('/api/health').set('Origin', 'https://evil.example');
  expect(no.headers['access-control-allow-origin'] === undefined).toBe(true);
});
