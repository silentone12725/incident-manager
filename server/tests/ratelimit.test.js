process.env.RATE_LIMIT_AUTH_MAX = '3';
process.env.RATE_LIMIT_WEBHOOK_MAX = '3';
const { describe, it, before, after } = require('node:test');
const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { expect } = require('./helpers');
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

describe('rate limits', () => {
  it('auth: login, token and register share one bucket per IP', async () => {
    const bad = { email: 'ada@example.com', password: 'wrong-password' };
    for (let i = 0; i < 3; i++) expect((await request(app).post('/api/auth/login').send(bad)).status).toBe(401);
    const fourth = await request(app).post('/api/auth/login').send(bad);
    expect(fourth.status).toBe(429);
    expect(fourth.body.error).toBe('Too many requests');
    expect((await request(app).post('/api/auth/token').send(bad)).status).toBe(429);
    expect((await request(app).post('/api/auth/register').send({ name: 'A', email: 'a@example.com', password: 'password123' })).status).toBe(429);
    expect((await request(app).get('/api/health')).status).toBe(200);
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
  });

  it('webhook: its own bucket', async () => {
    const post = () => request(app).post('/api/webhook/alerts').set('x-api-key', config.webhookApiKey).send({ alerts: [] });
    for (let i = 0; i < 3; i++) expect((await post()).status === 429).toBe(false);
    expect((await post()).status).toBe(429);
  });
});
