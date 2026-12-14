// backend/config/db.js
const mongoose = require('mongoose');
const { logger } = require('../utils/logger');
require('dotenv').config();

let cached = global.mongoose;
if (!cached) {
  cached = global.mongoose = { conn: null, promise: null, listenersAttached: false };
}

const DRIVER_TIMEOUT_OPTIONS = {
  serverSelectionTimeoutMS: 5000,
  connectTimeoutMS: 5000,
  socketTimeoutMS: 20000,
  maxIdleTimeMS: 10000,
  monitorCommands: true,
};

const IGNORED_MONITORED_COMMANDS = new Set([
  'hello',
  'isMaster',
  'ismaster',
  'ping',
  'buildInfo',
  'saslStart',
  'saslContinue',
  'endSessions',
  'getMore',
]);

const monitoredClients = new WeakSet();

const parseSlowQueryThreshold = (rawVal = process.env.SLOW_QUERY_THRESHOLD_MS) => {
  if (rawVal === undefined || rawVal === null || rawVal === '') return 500;
  const parsed = parseInt(rawVal, 10);
  if (Number.isNaN(parsed) || parsed < 0) return 500;
  return parsed;
};

const attachSlowQueryTelemetry = (client, options = {}) => {
  if (!client || typeof client.on !== 'function' || monitoredClients.has(client)) {
    return false;
  }
  monitoredClients.add(client);

  const handleCommandCompleted = (event, status) => {
    const thresholdMs =
      options.thresholdMs !== undefined
        ? options.thresholdMs
        : parseSlowQueryThreshold(process.env.SLOW_QUERY_THRESHOLD_MS);
    if (thresholdMs <= 0) return;

    const commandName = event?.commandName;
    if (!commandName || IGNORED_MONITORED_COMMANDS.has(commandName)) return;

    const durationMs = Number(event?.duration);
    if (Number.isFinite(durationMs) && durationMs >= thresholdMs) {
      logger.warn(
        {
          module: 'db',
          op: commandName,
          durationMs,
          thresholdMs,
          status,
        },
        'Slow MongoDB operation detected'
      );
    }
  };

  client.on('commandSucceeded', (event) => handleCommandCompleted(event, 'succeeded'));
  client.on('commandFailed', (event) => handleCommandCompleted(event, 'failed'));
  return true;
};

const parsePoolSize = (rawVal) => {
  const isServerless = Boolean(process.env.VERCEL);
  const defaultVal = isServerless ? 5 : 10;
  if (!rawVal) return defaultVal;

  const parsed = parseInt(rawVal, 10);
  if (Number.isNaN(parsed) || parsed < 1 || parsed > 100) {
    logger.warn({ rawVal, defaultVal }, 'Invalid MONGO_MAX_POOL_SIZE; using default');
    return defaultVal;
  }
  return parsed;
};

const attachConnectionListeners = () => {
  if (cached.listenersAttached) return;
  cached.listenersAttached = true;

  mongoose.connection.on('disconnected', () => {
    cached.conn = null;
    cached.promise = null;
    logger.warn('MongoDB connection disconnected; cleared cached connection promise');
  });

  mongoose.connection.on('close', () => {
    cached.conn = null;
    cached.promise = null;
    logger.warn('MongoDB connection closed; cleared cached connection promise');
  });

  mongoose.connection.on('reconnected', () => {
    logger.info({ module: 'db' }, 'MongoDB connection reconnected');
  });

  mongoose.connection.on('error', (err) => {
    logger.error({ module: 'db', err }, 'MongoDB connection runtime error');
  });
};

const ALLOWED_TEST_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

/**
 * Enforces a strict local-only host allowlist whenever NODE_ENV === 'test' (AUDIT-V3 R1a).
 * Prevents any test suite from accidentally connecting to Atlas (both mongodb+srv:// and
 * non-SRV mongodb://...mongodb.net) while supporting local single-host and comma-delimited
 * replica-set URIs (e.g. mongodb://127.0.0.1:27017,127.0.0.1:27018/finstat_test?replicaSet=rs0).
 */
const assertSafeTestUri = (uri) => {
  if (process.env.NODE_ENV !== 'test') return;
  if (!uri || typeof uri !== 'string') {
    throw new Error('Refusing to connect in NODE_ENV=test: MongoDB URI is missing or invalid');
  }
  if (global.__MONGO_MEMORY_URI__ && uri === global.__MONGO_MEMORY_URI__) {
    return;
  }
  const trimmed = uri.trim();
  if (/^mongodb\+srv:\/\//i.test(trimmed)) {
    throw new Error('Refusing to connect to mongodb+srv:// URI in NODE_ENV=test');
  }
  const match = trimmed.match(/^mongodb:\/\/(?:[^@/]+@)?([^/?]+)/i);
  if (!match || !match[1]) {
    throw new Error('Refusing to connect in NODE_ENV=test: unable to parse MongoDB host list');
  }
  const hostEntries = match[1].split(',').map((h) => h.trim()).filter(Boolean);
  if (hostEntries.length === 0) {
    throw new Error('Refusing to connect in NODE_ENV=test: empty MongoDB host list');
  }
  for (const entry of hostEntries) {
    let hostname = entry;
    if (entry.startsWith('[')) {
      const endBracket = entry.indexOf(']');
      if (endBracket === -1) {
        throw new Error(`Refusing to connect in NODE_ENV=test: malformed IPv6 host "${entry}"`);
      }
      hostname = entry.slice(1, endBracket);
    } else {
      hostname = entry.split(':')[0];
    }
    if (!ALLOWED_TEST_HOSTS.has(hostname.toLowerCase())) {
      throw new Error(
        `Refusing to connect to non-local MongoDB host "${hostname}" in NODE_ENV=test`
      );
    }
  }
};

const connectDB = async () => {
  attachConnectionListeners();

  if (mongoose.connection && mongoose.connection.readyState === 1) {
    cached.conn = mongoose.connection;
    return mongoose.connection;
  }

  if (!cached.promise) {
    const opts = {
      ...DRIVER_TIMEOUT_OPTIONS,
      maxPoolSize: parsePoolSize(process.env.MONGO_MAX_POOL_SIZE),
    };

    const uri =
      process.env.MONGO_URI ||
      (process.env.NODE_ENV === 'test' ? 'mongodb://127.0.0.1:27017/finstat_test' : undefined);

    assertSafeTestUri(uri);

    cached.promise = mongoose.connect(uri, opts).then((mongooseInstance) => {
      if (typeof mongoose.connection.getClient === 'function') {
        attachSlowQueryTelemetry(mongoose.connection.getClient());
      }
      logger.info({ maxPoolSize: opts.maxPoolSize }, 'MongoDB connected');
      return mongooseInstance;
    });
  }

  try {
    cached.conn = await cached.promise;
    return cached.conn;
  } catch (err) {
    cached.promise = null;
    cached.conn = null;
    logger.error({ err }, 'MongoDB connection error');
    throw err;
  }
};

const resetCache = () => {
  cached.conn = null;
  cached.promise = null;
};

connectDB.parsePoolSize = parsePoolSize;
connectDB.parseSlowQueryThreshold = parseSlowQueryThreshold;
connectDB.attachConnectionListeners = attachConnectionListeners;
connectDB.attachSlowQueryTelemetry = attachSlowQueryTelemetry;
connectDB.IGNORED_MONITORED_COMMANDS = IGNORED_MONITORED_COMMANDS;
connectDB.assertSafeTestUri = assertSafeTestUri;
connectDB.resetCache = resetCache;
connectDB.DRIVER_TIMEOUT_OPTIONS = DRIVER_TIMEOUT_OPTIONS;

module.exports = connectDB;
