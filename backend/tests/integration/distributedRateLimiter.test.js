// backend/tests/integration/distributedRateLimiter.test.js
const express = require('express');
const request = require('supertest');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');
const RateLimitEntry = require('../../models/RateLimitEntry');
const { MongooseRateLimitStore } = require('../../utils/mongooseRateLimitStore');
const {
  createAuthRateLimiter,
  createGlobalApiRateLimiter,
} = require('../../middleware/rateLimiter');

describe('Phase A2-1e (AUD2-SEC-006): Distributed Mongoose TTL Rate Limiter Integration Tests', () => {
  beforeAll(async () => {
    await connect();
    await RateLimitEntry.createIndexes();
  }, 30000);

  beforeEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  test('T1: persists rate-limit state across separate store instances (simulating serverless cold start / second worker)', async () => {
    // Worker A
    const storeA = new MongooseRateLimitStore({ prefix: 'rl:auth:', windowMs: 60000 });
    const appA = express();
    appA.use('/api/auth', createAuthRateLimiter({ store: storeA, max: 3, skip: () => false }));
    appA.post('/api/auth/login', (req, res) => res.status(200).json({ ok: true }));

    // Worker B (brand new Express app + brand new store instance, same MongoDB)
    const storeB = new MongooseRateLimitStore({ prefix: 'rl:auth:', windowMs: 60000 });
    const appB = express();
    appB.use('/api/auth', createAuthRateLimiter({ store: storeB, max: 3, skip: () => false }));
    appB.post('/api/auth/login', (req, res) => res.status(200).json({ ok: true }));

    // Exhaust quota on Worker A (3 requests)
    for (let i = 0; i < 3; i += 1) {
      const res = await request(appA).post('/api/auth/login');
      expect(res.status).toBe(200);
    }

    // 4th request hits Worker B — must see totalHits === 4 and return 429
    const resB = await request(appB).post('/api/auth/login');
    expect(resB.status).toBe(429);
    expect(resB.body.success).toBe(false);
    expect(resB.body.statusCode).toBe(429);
  });

  test('T2: handles 15-way concurrent cold-bucket burst atomically without E11000 errors or lost hits', async () => {
    const store = new MongooseRateLimitStore({ prefix: 'rl:burst:', windowMs: 60000 });

    const results = await Promise.all(
      Array.from({ length: 15 }, () => store.increment('10.0.0.1'))
    );

    expect(results).toHaveLength(15);
    for (const r of results) {
      expect(r.totalHits).toBeGreaterThanOrEqual(1);
      expect(r.resetTime).toBeInstanceOf(Date);
      expect(r.resetTime.getTime()).toBeGreaterThan(Date.now());
    }

    const doc = await RateLimitEntry.findOne({ key: 'rl:burst:10.0.0.1' }).lean();
    expect(doc).not.toBeNull();
    expect(doc.totalHits).toBe(15);
  });

  test('T4: globalApiRateLimiter enforces limit on /api/* while explicitly exempting /api/health', async () => {
    const store = new MongooseRateLimitStore({ prefix: 'rl:global:', windowMs: 60000 });
    const app = express();

    const prevEnable = process.env.ENABLE_GLOBAL_RATE_LIMIT;
    process.env.ENABLE_GLOBAL_RATE_LIMIT = 'true';
    try {
      app.use('/api', createGlobalApiRateLimiter({ store, max: 3 }));
      app.get('/api/health', (req, res) => res.status(200).json({ status: 'UP' }));
      app.get('/api/items', (req, res) => res.status(200).json({ items: [] }));

      // 3 allowed requests to /api/items
      for (let i = 0; i < 3; i += 1) {
        const res = await request(app).get('/api/items');
        expect(res.status).toBe(200);
      }

      // 4th request to /api/items returns 429
      const blocked = await request(app).get('/api/items');
      expect(blocked.status).toBe(429);
      expect(blocked.body.success).toBe(false);
      expect(blocked.body.statusCode).toBe(429);

      // /api/health remains exempt even while IP is over global quota
      for (let i = 0; i < 5; i += 1) {
        const health = await request(app).get('/api/health');
        expect(health.status).toBe(200);
        expect(health.body.status).toBe('UP');
      }
    } finally {
      if (prevEnable === undefined) {
        delete process.env.ENABLE_GLOBAL_RATE_LIMIT;
      } else {
        process.env.ENABLE_GLOBAL_RATE_LIMIT = prevEnable;
      }
    }
  });

  test('T7: resets expired bucket cleanly to totalHits=1 with fresh future expiresAt', async () => {
    const past = new Date(Date.now() - 5000);
    await RateLimitEntry.create({
      key: 'rl:expiry:192.168.1.5',
      totalHits: 99,
      expiresAt: past,
    });

    const store = new MongooseRateLimitStore({ prefix: 'rl:expiry:', windowMs: 60000 });
    const result = await store.increment('192.168.1.5');

    expect(result.totalHits).toBe(1);
    expect(result.resetTime.getTime()).toBeGreaterThan(Date.now());

    // Confirm TTL index exists on RateLimitEntry collection
    const indexes = await RateLimitEntry.collection.indexes();
    const ttlIdx = indexes.find((idx) => idx.key && idx.key.expiresAt === 1);
    expect(ttlIdx).toBeDefined();
    expect(ttlIdx.expireAfterSeconds).toBe(0);
  });
});
