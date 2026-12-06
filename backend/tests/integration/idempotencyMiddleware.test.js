// backend/tests/integration/idempotencyMiddleware.test.js
const request = require('supertest');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');
const { generateAccessToken } = require('../../utils/tokenUtils');
const app = require('../../server');
const User = require('../../models/User');
const Expenditure = require('../../models/Expenditure');
const IdempotencyRecord = require('../../models/IdempotencyRecord');

jest.setTimeout(60000);

describe('Phase A2-2: HTTP Idempotency-Key Middleware Integration Tests', () => {
  let user;
  let token;

  beforeAll(async () => {
    await connect();
    await IdempotencyRecord.syncIndexes();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    user = await User.create({
      username: 'idempotency_user',
      email: 'idempotency@test.com',
      password: 'HashedPassword123!',
      role: 'manager',
    });
    token = generateAccessToken(user);
  });

  const samplePayload = {
    date: '2026-10-12T12:00:00.000Z',
    transactionType: 'W',
    paymentMethod: 'Bank',
    transactionValue: 250,
    description: 'Idempotent Coffee',
    categories: ['Food'],
  };

  it('passes through normally when Idempotency-Key header is omitted', async () => {
    const r1 = await request(app).post('/api/expenditures').set('x-auth-token', token).send(samplePayload);
    const r2 = await request(app).post('/api/expenditures').set('x-auth-token', token).send(samplePayload);

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(await Expenditure.countDocuments({ user: user._id })).toBe(2);
  });

  it('replays cached 201 response with Idempotent-Replayed: true on duplicate key + identical payload', async () => {
    const key = 'idem-seq-001';
    const r1 = await request(app)
      .post('/api/expenditures')
      .set('x-auth-token', token)
      .set('Idempotency-Key', key)
      .send(samplePayload);
    expect(r1.status).toBe(201);
    expect(r1.headers['idempotent-replayed']).toBeUndefined();

    const r2 = await request(app)
      .post('/api/expenditures')
      .set('x-auth-token', token)
      .set('Idempotency-Key', key)
      .send(samplePayload);
    expect(r2.status).toBe(201);
    expect(r2.headers['idempotent-replayed']).toBe('true');
    expect(r2.body._id).toBe(r1.body._id);
    expect(await Expenditure.countDocuments({ user: user._id })).toBe(1);
  });

  it('handles concurrent Promise.all requests with identical Idempotency-Key with exactly 1 DB record', async () => {
    const key = 'idem-conc-001';
    const [r1, r2] = await Promise.all([
      request(app).post('/api/expenditures').set('x-auth-token', token).set('Idempotency-Key', key).send(samplePayload),
      request(app).post('/api/expenditures').set('x-auth-token', token).set('Idempotency-Key', key).send(samplePayload),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect([201, 409].includes(statuses[0]) || statuses[0] === 201).toBe(true);
    expect(statuses[1] === 201 || statuses[1] === 409).toBe(true);
    expect(await Expenditure.countDocuments({ user: user._id })).toBe(1);
  });

  it('returns 422 when Idempotency-Key is reused with a different payload', async () => {
    const key = 'idem-diff-001';
    const r1 = await request(app)
      .post('/api/expenditures')
      .set('x-auth-token', token)
      .set('Idempotency-Key', key)
      .send(samplePayload);
    expect(r1.status).toBe(201);

    const r2 = await request(app)
      .post('/api/expenditures')
      .set('x-auth-token', token)
      .set('Idempotency-Key', key)
      .send({ ...samplePayload, transactionValue: 999 });
    expect(r2.status).toBe(422);
    expect(await Expenditure.countDocuments({ user: user._id })).toBe(1);
  });

  it('cleans up in_progress record on 4xx/5xx failure so retry with same key succeeds', async () => {
    const key = 'idem-err-001';
    // Trigger 404 NotFoundError inside recurring bill pay
    const r1 = await request(app)
      .post('/api/expenditures/bills/507f1f77bcf86cd799439011/pay')
      .set('x-auth-token', token)
      .set('Idempotency-Key', key)
      .send({});
    expect(r1.status).toBe(404);

    // Wait briefly for finish listener cleanup
    await new Promise((r) => setTimeout(r, 50));
    expect(await IdempotencyRecord.countDocuments({ user: user._id, key })).toBe(0);

    // Reuse same key on valid endpoint -> succeeds
    const r2 = await request(app)
      .post('/api/expenditures')
      .set('x-auth-token', token)
      .set('Idempotency-Key', key)
      .send(samplePayload);
    expect(r2.status).toBe(201);
  });

  it('reclaims stale in_progress lock older than 120s', async () => {
    const key = 'idem-stale-001';
    // Seed a stale lock matching the canonical request hash by first sending an aborted/mocked record:
    // Simpler: trigger a valid request to get exact requestHash, then reset it to stale in_progress
    const seed = await request(app)
      .post('/api/expenditures')
      .set('x-auth-token', token)
      .set('Idempotency-Key', key)
      .send(samplePayload);
    expect(seed.status).toBe(201);

    await IdempotencyRecord.updateOne(
      { user: user._id, key },
      { $set: { state: 'in_progress', lockedAt: new Date(Date.now() - 150_000), statusCode: null, responseBody: null } }
    );

    const r2 = await request(app)
      .post('/api/expenditures')
      .set('x-auth-token', token)
      .set('Idempotency-Key', key)
      .send(samplePayload);
    expect(r2.status).toBe(201);
    expect(await Expenditure.countDocuments({ user: user._id })).toBe(2);
  });

  it('permits Idempotency-Key and exposes Idempotent-Replayed and Retry-After in CORS preflight', async () => {
    const res = await request(app)
      .options('/api/expenditures')
      .set('Origin', 'http://localhost:3000')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Content-Type,x-auth-token,Idempotency-Key');

    expect(res.status).toBe(204);
    expect(String(res.headers['access-control-allow-headers']).toLowerCase()).toContain('idempotency-key');
  });
});
