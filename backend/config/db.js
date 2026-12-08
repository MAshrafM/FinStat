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

    cached.promise = mongoose.connect(uri, opts).then((mongooseInstance) => {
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
connectDB.resetCache = resetCache;
connectDB.DRIVER_TIMEOUT_OPTIONS = DRIVER_TIMEOUT_OPTIONS;

module.exports = connectDB;
