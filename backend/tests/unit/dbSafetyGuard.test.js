// backend/tests/unit/dbSafetyGuard.test.js
const mongoose = require('mongoose');
const connectDB = require('../../config/db');

describe('Phase A3-1a (U1 / R1a): Local-Only Test MongoDB URI Allowlist Guard', () => {
  const origNodeEnv = process.env.NODE_ENV;
  const origMongoUri = process.env.MONGO_URI;

  beforeEach(() => {
    connectDB.resetCache();
    process.env.NODE_ENV = 'test';
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env.NODE_ENV = origNodeEnv;
    if (origMongoUri === undefined) delete process.env.MONGO_URI;
    else process.env.MONGO_URI = origMongoUri;
    connectDB.resetCache();
  });

  test('blocks mongodb+srv:// Atlas URI before mongoose.connect() is invoked', async () => {
    const connectSpy = jest.spyOn(mongoose, 'connect').mockResolvedValue(mongoose);
    process.env.MONGO_URI = 'mongodb+srv://user:pass@cluster0.abcde.mongodb.net/finstat';

    await expect(connectDB()).rejects.toThrow(/Refusing to connect to mongodb\+srv/i);
    expect(connectSpy).not.toHaveBeenCalled();
  });

  test('blocks non-SRV remote mongodb://...mongodb.net URI before mongoose.connect()', async () => {
    const connectSpy = jest.spyOn(mongoose, 'connect').mockResolvedValue(mongoose);
    process.env.MONGO_URI = 'mongodb://user:pass@cluster0-shard-00-00.abcde.mongodb.net:27017/finstat';

    await expect(connectDB()).rejects.toThrow(/non-local MongoDB host/i);
    expect(connectSpy).not.toHaveBeenCalled();
  });

  test('blocks mixed replica-set URI containing any non-local host', async () => {
    const connectSpy = jest.spyOn(mongoose, 'connect').mockResolvedValue(mongoose);
    process.env.MONGO_URI = 'mongodb://127.0.0.1:27017,db.prod.internal:27017/finstat?replicaSet=rs0';

    await expect(connectDB()).rejects.toThrow(/non-local MongoDB host/i);
    expect(connectSpy).not.toHaveBeenCalled();
  });

  test('allows single-host localhost, 127.0.0.1, and IPv6 [::1] URIs in NODE_ENV=test', () => {
    expect(() => connectDB.assertSafeTestUri('mongodb://127.0.0.1:27017/finstat_test')).not.toThrow();
    expect(() => connectDB.assertSafeTestUri('mongodb://localhost:27017/finstat_test')).not.toThrow();
    expect(() => connectDB.assertSafeTestUri('mongodb://[::1]:27017/finstat_test')).not.toThrow();
  });

  test('allows comma-delimited local replica-set URI in NODE_ENV=test', async () => {
    const connectSpy = jest.spyOn(mongoose, 'connect').mockResolvedValue(mongoose);
    process.env.MONGO_URI = 'mongodb://127.0.0.1:27017,127.0.0.1:27018/finstat_test?replicaSet=rs0';

    await expect(connectDB()).resolves.toBe(mongoose);
    expect(connectSpy).toHaveBeenCalledTimes(1);
  });
});
