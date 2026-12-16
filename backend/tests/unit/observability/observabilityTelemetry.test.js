// backend/tests/unit/observability/observabilityTelemetry.test.js
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const mongoose = require('mongoose');
const request = require('supertest');
const app = require('../../../server');
const { NEW_ENDPOINTS } = require('../../fixtures/newEndpoints');
const { logger } = require('../../../utils/logger');
const errorHandler = require('../../../middleware/errorHandler');
const connectDB = require('../../../config/db');
const { validateEnv } = require('../../../config/envValidator');
const {
  executeInTransaction,
  getTransactionMetrics,
  resetTransactionMetrics,
} = require('../../../utils/ledgerHelpers');

const BACKEND_ROOT = path.resolve(__dirname, '../../..');

function collectJsFiles(dirPath) {
  const results = [];
  if (!fs.existsSync(dirPath)) return results;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      results.push(full);
    }
  }
  return results;
}

describe('Phase A2-6a: Observability, PII Scrubbing, DB Telemetry & Tx Metrics', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    resetTransactionMetrics();
  });

  test('T1: zero runtime console.* calls remain across backend runtime paths (AUD2-OBS-001)', () => {
    const runtimeFiles = [
      path.join(BACKEND_ROOT, 'server.js'),
      path.join(BACKEND_ROOT, 'config/db.js'),
      path.join(BACKEND_ROOT, 'config/envValidator.js'),
      ...collectJsFiles(path.join(BACKEND_ROOT, 'routes')),
      ...collectJsFiles(path.join(BACKEND_ROOT, 'services')),
      ...collectJsFiles(path.join(BACKEND_ROOT, 'middleware')),
      ...collectJsFiles(path.join(BACKEND_ROOT, 'jobs')),
      ...collectJsFiles(path.join(BACKEND_ROOT, 'utils')),
    ].filter((f) => fs.existsSync(f));

    const offenders = [];
    const consolePattern = /\bconsole\.(log|warn|error|info|debug)\s*\(/;

    for (const filePath of runtimeFiles) {
      const content = fs.readFileSync(filePath, 'utf-8');
      const lines = content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (consolePattern.test(line)) {
          offenders.push(`${path.relative(BACKEND_ROOT, filePath)}:${idx + 1}: ${line.trim()}`);
        }
      });
    }

    expect(offenders).toEqual([]);
  });

  test('T2: errorHandler strips query strings and seederUser/certificatePayoutJob scrub sensitive data (AUD2-OBS-003)', () => {
    const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});

    const req = {
      requestId: 'req-obs-test-1',
      method: 'GET',
      originalUrl: '/api/protected?token=super_secret_token&otp=123456',
      path: '/api/protected',
    };
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };

    errorHandler(new Error('Unexpected crash'), req, res, jest.fn());

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const loggedMeta = errorSpy.mock.calls[0][0];
    expect(loggedMeta.path).toBe('/api/protected');
    expect(JSON.stringify(loggedMeta)).not.toContain('super_secret_token');

    // Verify seederUser.js (when present in local dev checkout) does not print plaintext PASSWORD
    const seederPath = path.join(BACKEND_ROOT, '_seeders/seederUser.js');
    if (fs.existsSync(seederPath)) {
      const seederSource = fs.readFileSync(seederPath, 'utf-8');
      expect(seederSource).not.toMatch(/Password:\s*\$\{PASSWORD\}/);
    }

    // Verify certificatePayoutJob.js does not log cert.name or raw EGP payout amounts
    const certJobSource = fs.readFileSync(
      path.join(BACKEND_ROOT, 'jobs/certificatePayoutJob.js'),
      'utf-8'
    );
    expect(certJobSource).not.toMatch(/logger\.\w+\([^)]*cert\.name/);
    expect(certJobSource).not.toMatch(/logger\.\w+\([^)]*totalDisbursedEgp/);
  });

  test('T3a: db.js logs reconnected/error lifecycle events and slow MongoDB commands via driver monitoring (AUD2-OBS-004)', () => {
    const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => {});
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
    const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});

    connectDB.attachConnectionListeners();

    mongoose.connection.emit('reconnected');
    expect(infoSpy).toHaveBeenCalledWith(
      expect.objectContaining({ module: 'db' }),
      'MongoDB connection reconnected'
    );

    const connErr = new Error('Socket reset');
    mongoose.connection.emit('error', connErr);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ module: 'db', err: connErr }),
      'MongoDB connection runtime error'
    );

    // Driver command monitoring (model-import-order independent, covers aggregate & find)
    const fakeClient = new EventEmitter();
    expect(connectDB.attachSlowQueryTelemetry(fakeClient, { thresholdMs: 100 })).toBe(true);
    // Second call on same client is a no-op (prevents duplicate warnings)
    expect(connectDB.attachSlowQueryTelemetry(fakeClient, { thresholdMs: 100 })).toBe(false);

    // Slow find -> warns
    fakeClient.emit('commandSucceeded', { commandName: 'find', duration: 250 });
    // Slow aggregate -> warns
    fakeClient.emit('commandSucceeded', { commandName: 'aggregate', duration: 150 });
    // Fast find -> ignored
    fakeClient.emit('commandSucceeded', { commandName: 'find', duration: 25 });
    // Slow internal heartbeat -> ignored
    fakeClient.emit('commandSucceeded', { commandName: 'hello', duration: 900 });
    fakeClient.emit('commandSucceeded', { commandName: 'ping', duration: 800 });

    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenNthCalledWith(
      1,
      { module: 'db', op: 'find', durationMs: 250, thresholdMs: 100, status: 'succeeded' },
      'Slow MongoDB operation detected'
    );
    expect(warnSpy).toHaveBeenNthCalledWith(
      2,
      { module: 'db', op: 'aggregate', durationMs: 150, thresholdMs: 100, status: 'succeeded' },
      'Slow MongoDB operation detected'
    );
  });

  test('T3b: ledgerHelpers.executeInTransaction tracks started, committed, retried, and aborted metrics (AUD2-OBS-004)', async () => {
    jest.spyOn(logger, 'warn').mockImplementation(() => {});
    const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
    resetTransactionMetrics();

    const endSession = jest.fn().mockResolvedValue(undefined);
    const withTransaction = jest
      .fn()
      // First tx: retries once then commits
      .mockImplementationOnce(async (cb) => {
        try {
          await cb();
        } catch {
          // simulate driver retry
        }
        await cb();
      })
      // Second tx: aborts
      .mockImplementationOnce(async (cb) => {
        await cb();
      });

    jest.spyOn(mongoose, 'startSession').mockResolvedValue({ withTransaction, endSession });

    let call = 0;
    const res = await executeInTransaction(async () => {
      call += 1;
      if (call === 1) throw new Error('Transient conflict');
      return 'ok';
    });
    expect(res).toBe('ok');

    await expect(
      executeInTransaction(async () => {
        throw new Error('Fatal validation error');
      })
    ).rejects.toThrow('Fatal validation error');

    expect(getTransactionMetrics()).toEqual({
      started: 2,
      committed: 1,
      retried: 1,
      aborted: 1,
    });
    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        module: 'ledgerHelpers',
        attempt: 1,
        durationMs: expect.any(Number),
      }),
      'MongoDB transaction aborted'
    );
  });

  test('T6: envValidator validates optional SLOW_QUERY_THRESHOLD_MS and logs failures via logger.error', () => {
    const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
    const baseEnv = {
      NODE_ENV: 'test',
      MONGO_URI: 'mongodb://127.0.0.1:27017/test',
      JWT_SECRET: 'test_secret_at_least_8_chars',
      CRON_SECRET: 'cron_secret_16_chars_min',
      ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    };

    expect(validateEnv(baseEnv).SLOW_QUERY_THRESHOLD_MS).toBeUndefined();
    expect(validateEnv({ ...baseEnv, SLOW_QUERY_THRESHOLD_MS: '250' }).SLOW_QUERY_THRESHOLD_MS).toBe(250);
    expect(validateEnv({ ...baseEnv, SLOW_QUERY_THRESHOLD_MS: '0' }).SLOW_QUERY_THRESHOLD_MS).toBe(0);

    expect(() => validateEnv({ ...baseEnv, SLOW_QUERY_THRESHOLD_MS: '-10' })).toThrow(
      'Environment validation failed'
    );
    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        issues: expect.arrayContaining([
          expect.objectContaining({ path: 'SLOW_QUERY_THRESHOLD_MS' }),
        ]),
      }),
      'FATAL: Environment validation failed'
    );
  });

  test.each(NEW_ENDPOINTS)(
    'T7 [W2a T11-W2]: $method $path ($phase) emits X-Request-Id & structured latency telemetry without PII',
    async ({ method, path: routePath }) => {
      const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => {});
      const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
      const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});

      const reqId = `req-manifest-${routePath.replace(/[^a-z0-9]/gi, '-')}`;
      const httpMethod = method.toLowerCase();
      const res = await request(app)[httpMethod](
        `${routePath}?secretToken=pii_must_not_log`
      ).set('X-Request-Id', reqId);

      // Route must be mounted (auth returns 401 or DB guard 503; never 404 unmounted)
      expect(res.status).not.toBe(404);
      expect(res.headers['x-request-id']).toBe(reqId);

      const allLogs = [...infoSpy.mock.calls, ...warnSpy.mock.calls, ...errorSpy.mock.calls];
      const completionLog = allLogs.find(([, msg]) => msg === 'HTTP request completed');
      expect(completionLog).toBeDefined();
      expect(completionLog[0]).toEqual(
        expect.objectContaining({
          requestId: reqId,
          method,
          path: routePath,
          statusCode: res.status,
          durationMs: expect.any(Number),
        })
      );
      expect(JSON.stringify(completionLog[0])).not.toContain('pii_must_not_log');
    }
  );
});
