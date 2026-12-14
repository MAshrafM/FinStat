// backend/tests/unit/dbResilience.test.js
const mongoose = require('mongoose');
const connectDB = require('../../config/db');
const { verifyTransactionSupport } = require('../../config/verifyTransactionSupport');
const ensureDbConnection = require('../../middleware/ensureDbConnection');
const { logger } = require('../../utils/logger');

describe('Phase A2-4a: DB Serverless Resilience & Connection Lifecycle Unit Tests', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.restoreAllMocks();
    process.env = { ...originalEnv, MONGO_URI: 'mongodb://127.0.0.1:27017/finstat_test' };
    delete process.env.VERCEL;
    delete process.env.MONGO_MAX_POOL_SIZE;
    connectDB.resetCache();
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('connectDB.parsePoolSize (AUD2-DB-003)', () => {
    it('defaults to 5 on Vercel serverless and 10 on standalone production/dev', () => {
      process.env.NODE_ENV = 'production';
      expect(connectDB.parsePoolSize(undefined)).toBe(10);

      process.env.VERCEL = '1';
      expect(connectDB.parsePoolSize(undefined)).toBe(5);
    });

    it('honors valid MONGO_MAX_POOL_SIZE override and falls back on invalid values', () => {
      const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
      expect(connectDB.parsePoolSize('15')).toBe(15);
      expect(connectDB.parsePoolSize('0')).toBe(10);
      expect(connectDB.parsePoolSize('abc')).toBe(10);
      expect(warnSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('connectDB timeouts, promise dedupe, error propagation & disconnect reset (AUD2-DB-001, 002, 004)', () => {
    it('passes explicit driver timeouts and deduplicates concurrent cold-start calls', async () => {
      const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => {});
      let resolveConnect;
      const connectSpy = jest.spyOn(mongoose, 'connect').mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveConnect = resolve;
          })
      );
      const origReadyState = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
      Object.defineProperty(mongoose.connection, 'readyState', { value: 0, configurable: true });

      try {
        process.env.VERCEL = '1';
        const p1 = connectDB();
        const p2 = connectDB();
        expect(connectSpy).toHaveBeenCalledTimes(1);
        expect(connectSpy).toHaveBeenCalledWith(expect.any(String), {
          maxPoolSize: 5,
          serverSelectionTimeoutMS: 5000,
          connectTimeoutMS: 5000,
          socketTimeoutMS: 20000,
          maxIdleTimeMS: 10000,
          monitorCommands: true,
        });

        resolveConnect(mongoose);
        const [r1, r2] = await Promise.all([p1, p2]);
        expect(r1).toBe(mongoose);
        expect(r2).toBe(mongoose);
        expect(infoSpy).toHaveBeenCalledTimes(1);
      } finally {
        if (origReadyState) {
          Object.defineProperty(mongoose.connection, 'readyState', origReadyState);
        } else {
          delete mongoose.connection.readyState;
        }
      }
    });

    it('clears cached promise and rethrows without calling process.exit(1) on connection failure', async () => {
      const exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {});
      const errSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
      const connectSpy = jest
        .spyOn(mongoose, 'connect')
        .mockRejectedValueOnce(new Error('Atlas unreachable'))
        .mockResolvedValueOnce(mongoose);

      const origReadyState = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
      Object.defineProperty(mongoose.connection, 'readyState', { value: 0, configurable: true });

      try {
        await expect(connectDB()).rejects.toThrow('Atlas unreachable');
        expect(exitSpy).not.toHaveBeenCalled();
        expect(errSpy).toHaveBeenCalledTimes(1);

        // Next call retries fresh because cached.promise was cleared
        const recovered = await connectDB();
        expect(recovered).toBe(mongoose);
        expect(connectSpy).toHaveBeenCalledTimes(2);
      } finally {
        if (origReadyState) {
          Object.defineProperty(mongoose.connection, 'readyState', origReadyState);
        } else {
          delete mongoose.connection.readyState;
        }
      }
    });

    it('clears cached connection promise when disconnected event fires', async () => {
      jest.spyOn(logger, 'warn').mockImplementation(() => {});
      jest.spyOn(logger, 'info').mockImplementation(() => {});
      const connectSpy = jest.spyOn(mongoose, 'connect').mockResolvedValue(mongoose);

      const origReadyState = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
      Object.defineProperty(mongoose.connection, 'readyState', { value: 0, configurable: true });

      try {
        await connectDB();
        expect(connectSpy).toHaveBeenCalledTimes(1);

        mongoose.connection.emit('disconnected');

        await connectDB();
        expect(connectSpy).toHaveBeenCalledTimes(2);
      } finally {
        if (origReadyState) {
          Object.defineProperty(mongoose.connection, 'readyState', origReadyState);
        } else {
          delete mongoose.connection.readyState;
        }
      }
    });
  });

  describe('ensureDbConnection middleware (AUD2-DB-001, AUD2-BE-001)', () => {
    it('exempts /health and /health/ without calling mongoose.connect', async () => {
      const connectSpy = jest.spyOn(mongoose, 'connect');
      const next = jest.fn();

      await ensureDbConnection({ path: '/health', originalUrl: '/api/health' }, {}, next);
      await ensureDbConnection({ path: '/health/', originalUrl: '/api/health/' }, {}, next);

      expect(next).toHaveBeenCalledTimes(2);
      expect(connectSpy).not.toHaveBeenCalled();
    });

    it('returns HTTP 503 JSON envelope when connectDB fails', async () => {
      jest.spyOn(logger, 'error').mockImplementation(() => {});
      jest.spyOn(mongoose, 'connect').mockRejectedValue(new Error('Socket timeout'));
      const origReadyState = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
      Object.defineProperty(mongoose.connection, 'readyState', { value: 0, configurable: true });

      const json = jest.fn();
      const status = jest.fn(() => ({ json }));
      const next = jest.fn();

      try {
        await ensureDbConnection(
          { path: '/expenditures', originalUrl: '/api/expenditures', requestId: 'req-1' },
          { status },
          next
        );

        expect(next).not.toHaveBeenCalled();
        expect(status).toHaveBeenCalledWith(503);
        expect(json).toHaveBeenCalledWith({
          success: false,
          message: 'Database temporarily unavailable',
          msg: 'Database temporarily unavailable',
          statusCode: 503,
        });
      } finally {
        if (origReadyState) {
          Object.defineProperty(mongoose.connection, 'readyState', origReadyState);
        } else {
          delete mongoose.connection.readyState;
        }
      }
    });
  });

  describe('verifyTransactionSupport transient startup tolerance (AUD2-BE-001)', () => {
    it('returns { skipped: true } on transient network error when allowTransientFailure is true', async () => {
      const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
      const mockMongoose = {
        connection: {
          db: {
            admin: () => ({
              command: jest.fn().mockRejectedValue(new Error('ECONNRESET')),
            }),
          },
        },
      };

      const res = await verifyTransactionSupport(mockMongoose, { allowTransientFailure: true });
      expect(res).toEqual({ skipped: true, reason: 'ECONNRESET' });
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });

    it('still throws fatal error on confirmed standalone topology even when allowTransientFailure is true', async () => {
      const mockMongoose = {
        connection: {
          db: {
            admin: () => ({
              command: jest.fn().mockResolvedValue({ isWritablePrimary: true, ok: 1 }),
            }),
          },
        },
      };

      await expect(
        verifyTransactionSupport(mockMongoose, { allowTransientFailure: true })
      ).rejects.toThrow(/FATAL: Multi-document ACID transactions/);
    });
  });
});
