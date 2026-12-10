// backend/middleware/rateLimiter.js
/**
 * Phase A2-1e (AUD2-SEC-006):
 * Centralized distributed rate limiters backed by MongooseRateLimitStore (MongoDB TTL)
 * in production, with automatic MemoryStore fallback in dev/test and fail-open resilience.
 */
const rateLimit = require('express-rate-limit');
const { MongooseRateLimitStore } = require('../utils/mongooseRateLimitStore');

/**
 * Determines whether rate limiters should use the distributed Mongoose TTL store.
 * Defaults to MongoDB in production and MemoryStore in dev/test unless overridden via RATE_LIMIT_STORE.
 *
 * @param {NodeJS.ProcessEnv} [env=process.env]
 * @returns {boolean}
 */
function shouldUseMongoStore(env = process.env) {
  if (env.RATE_LIMIT_STORE === 'mongo') return true;
  if (env.RATE_LIMIT_STORE === 'memory') return false;
  return env.NODE_ENV === 'production';
}

function buildStore({ prefix, windowMs, store }) {
  if (store) return store;
  if (shouldUseMongoStore()) {
    return new MongooseRateLimitStore({ prefix, windowMs });
  }
  return undefined; // express-rate-limit defaults to MemoryStore
}

/**
 * Rate limiter factory for sensitive authentication endpoints (login, 2FA verify).
 * Default: 10 requests per 1 minute per IP.
 */
function createAuthRateLimiter({ store, skip, windowMs = 60 * 1000, max = 10 } = {}) {
  return rateLimit({
    windowMs,
    max,
    store: buildStore({ prefix: 'rl:auth:', windowMs, store }),
    passOnStoreError: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      statusCode: 429,
      message: 'Too many authentication attempts. Please try again in a minute.',
      msg: 'Too many authentication attempts. Please try again in a minute.',
    },
    skip:
      skip ||
      (() => process.env.NODE_ENV === 'test' || process.env.DISABLE_RATE_LIMIT === 'true'),
  });
}

/**
 * Rate limiter factory for bulk data export endpoints.
 * Default: 5 exports per 15 minutes per authenticated user (IP fallback).
 */
function createExportRateLimiter({ store, skip, windowMs = 15 * 60 * 1000, max = 5 } = {}) {
  return rateLimit({
    windowMs,
    max,
    store: buildStore({ prefix: 'rl:export:', windowMs, store }),
    passOnStoreError: true,
    keyGenerator: (req) => (req.user && req.user.id ? req.user.id : req.ip),
    standardHeaders: true,
    legacyHeaders: false,
    validate: { keyGeneratorIpFallback: false },
    message: {
      error: 'Too many export requests. Please wait 15 minutes before exporting again.',
    },
    skip: skip || (() => process.env.DISABLE_RATE_LIMIT === 'true'),
  });
}

/**
 * Baseline global API rate limiter mounted on /api.
 * Default: 120 requests per 1 minute per IP, active in production (or ENABLE_GLOBAL_RATE_LIMIT=true),
 * explicitly exempting /api/health.
 */
function createGlobalApiRateLimiter({ store, skip, windowMs, max } = {}) {
  const resolvedWindowMs =
    windowMs || parseInt(process.env.GLOBAL_RATE_LIMIT_WINDOW_MS, 10) || 60 * 1000;
  const resolvedMax = max || parseInt(process.env.GLOBAL_RATE_LIMIT_MAX, 10) || 120;

  return rateLimit({
    windowMs: resolvedWindowMs,
    max: resolvedMax,
    store: buildStore({ prefix: 'rl:global:', windowMs: resolvedWindowMs, store }),
    passOnStoreError: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      statusCode: 429,
      message: 'Too many requests. Please slow down and try again shortly.',
      msg: 'Too many requests. Please slow down and try again shortly.',
    },
    skip:
      skip ||
      ((req) => {
        if (/^\/health\/?$/.test(req.path)) return true;
        if (process.env.DISABLE_RATE_LIMIT === 'true') return true;
        return (
          process.env.NODE_ENV !== 'production' &&
          process.env.ENABLE_GLOBAL_RATE_LIMIT !== 'true'
        );
      }),
  });
}

const authRateLimiter = createAuthRateLimiter();
const exportRateLimiter = createExportRateLimiter();
const globalApiRateLimiter = createGlobalApiRateLimiter();

module.exports = {
  shouldUseMongoStore,
  createAuthRateLimiter,
  createExportRateLimiter,
  createGlobalApiRateLimiter,
  authRateLimiter,
  exportRateLimiter,
  globalApiRateLimiter,
};
