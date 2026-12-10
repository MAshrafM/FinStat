// backend/tests/unit/utils/mongooseRateLimitStore.test.js
const express = require('express');
const request = require('supertest');
const { MongooseRateLimitStore } = require('../../../utils/mongooseRateLimitStore');
const {
  shouldUseMongoStore,
  createAuthRateLimiter,
  createGlobalApiRateLimiter,
} = require('../../../middleware/rateLimiter');
const { validateEnv } = require('../../../config/envValidator');
const { logger } = require('../../../utils/logger');

describe('Phase A2-1e: MongooseRateLimitStore & envValidator Unit Tests', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  test('T3: shouldUseMongoStore selects mongo in production or RATE_LIMIT_STORE=mongo, and memory in test/dev', () => {
    expect(shouldUseMongoStore({ NODE_ENV: 'production' })).toBe(true);
    expect(shouldUseMongoStore({ NODE_ENV: 'test' })).toBe(false);
    expect(shouldUseMongoStore({ NODE_ENV: 'development' })).toBe(false);
    expect(shouldUseMongoStore({ NODE_ENV: 'test', RATE_LIMIT_STORE: 'mongo' })).toBe(true);
    expect(shouldUseMongoStore({ NODE_ENV: 'production', RATE_LIMIT_STORE: 'memory' })).toBe(false);
  });

  test('T5 (Unit): store error emits structured pino warn without PII and express-rate-limit fails open (200)', async () => {
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
    const failingModel = {
      findOneAndUpdate: jest.fn().mockRejectedValue(new Error('Simulated MongoNetworkError')),
    };

    const store = new MongooseRateLimitStore({
      prefix: 'rl:test-failopen:',
      windowMs: 60000,
      model: failingModel,
    });

    const app = express();
    app.use(
      '/api',
      createGlobalApiRateLimiter({
        store,
        max: 2,
        skip: () => false,
      })
    );
    app.get('/api/ping', (req, res) => res.status(200).json({ ok: true }));

    const res = await request(app).get('/api/ping');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        component: 'rateLimiter',
        prefix: 'rl:test-failopen:',
      }),
      'Rate limit store error; failing open'
    );
  });

  test('decrement enforces { totalHits: { $gt: 0 } } lower bound and resetKey deletes prefixed key', async () => {
    const mockModel = {
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      deleteOne: jest.fn().mockResolvedValue({ deletedCount: 1 }),
    };

    const store = new MongooseRateLimitStore({
      prefix: 'rl:auth:',
      windowMs: 60000,
      model: mockModel,
    });

    await store.decrement('127.0.0.1');
    expect(mockModel.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'rl:auth:127.0.0.1',
        totalHits: { $gt: 0 },
      }),
      { $inc: { totalHits: -1 } }
    );

    await store.resetKey('127.0.0.1');
    expect(mockModel.deleteOne).toHaveBeenCalledWith({ key: 'rl:auth:127.0.0.1' });
  });

  test('T6: envValidator validates RATE_LIMIT_STORE and coerces GLOBAL_RATE_LIMIT_MAX / WINDOW_MS', () => {
    const validBase = {
      NODE_ENV: 'test',
      PORT: '5000',
      MONGO_URI: 'mongodb://localhost:27017/finstat_test',
      JWT_SECRET: 'test-secret-1234',
      CRON_SECRET: 'cron-secret-123456',
      ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    };

    const parsed = validateEnv({
      ...validBase,
      RATE_LIMIT_STORE: 'mongo',
      GLOBAL_RATE_LIMIT_MAX: '150',
      GLOBAL_RATE_LIMIT_WINDOW_MS: '60000',
      ENABLE_GLOBAL_RATE_LIMIT: 'true',
      DISABLE_RATE_LIMIT: 'false',
    });

    expect(parsed.RATE_LIMIT_STORE).toBe('mongo');
    expect(parsed.GLOBAL_RATE_LIMIT_MAX).toBe(150);
    expect(parsed.GLOBAL_RATE_LIMIT_WINDOW_MS).toBe(60000);

    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(() =>
      validateEnv({ ...validBase, RATE_LIMIT_STORE: 'redis' })
    ).toThrow('Environment validation failed');
    expect(() =>
      validateEnv({ ...validBase, GLOBAL_RATE_LIMIT_MAX: '-5' })
    ).toThrow('Environment validation failed');
    expect(errSpy).toHaveBeenCalled();
  });

  test('createAuthRateLimiter constructs cleanly with custom MongooseRateLimitStore (localKeys=false)', () => {
    const store = new MongooseRateLimitStore({ prefix: 'rl:auth:custom:', windowMs: 60000 });
    expect(store.localKeys).toBe(false);
    expect(store.prefix).toBe('rl:auth:custom:');
    const limiter = createAuthRateLimiter({ store, skip: () => false });
    expect(typeof limiter).toBe('function');
  });
});
