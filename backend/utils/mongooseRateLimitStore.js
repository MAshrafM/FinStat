// backend/utils/mongooseRateLimitStore.js
/**
 * Phase A2-1e (AUD2-SEC-006):
 * Custom express-rate-limit v8 Store backed by MongoDB TTL collection (RateLimitEntry).
 * Avoids third-party rate-limit-mongo driver-v6 incompatibilities and reuses the
 * existing Mongoose connection pool with fail-open observability.
 */
const mongoose = require('mongoose');
const RateLimitEntry = require('../models/RateLimitEntry');
const { isMaintenanceReadOnly } = require('../middleware/maintenanceMode');
const { logger } = require('./logger');

function isDuplicateKeyError(err) {
  return Boolean(
    err &&
      (err.code === 11000 ||
        err.codeName === 'DuplicateKey' ||
        (typeof err.message === 'string' && err.message.includes('E11000')))
  );
}

class MongooseRateLimitStore {
  /**
   * @param {Object} [options]
   * @param {string} [options.prefix='rl:'] - Distinct prefix per limiter instance
   * @param {number} [options.windowMs=60000] - Default window duration in ms
   * @param {import('mongoose').Model} [options.model] - Optional model override for unit testing
   */
  constructor({ prefix = 'rl:', windowMs = 60 * 1000, model = RateLimitEntry } = {}) {
    this.localKeys = false;
    this.prefix = prefix;
    this.windowMs = windowMs;
    this.model = model;
  }

  init(options) {
    if (options && Number.isFinite(options.windowMs) && options.windowMs > 0) {
      this.windowMs = options.windowMs;
    }
  }

  prefixKey(key) {
    return `${this.prefix}${key}`;
  }

  assertConnected() {
    if (this.model === RateLimitEntry && mongoose.connection.readyState !== 1) {
      const err = new Error('MongoDB connection is not ready for rate limiting');
      err.code = 'RATE_LIMIT_DB_UNAVAILABLE';
      throw err;
    }
  }

  /**
   * Atomically increments an active bucket or resets/creates an expired/missing bucket.
   * Retries once on E11000 duplicate-key race during simultaneous cold-bucket upserts.
   * @param {string} key
   * @returns {Promise<{ totalHits: number, resetTime: Date }>}
   */
  async increment(key) {
    const fullKey = this.prefixKey(key);
    const now = new Date();
    const nextReset = new Date(now.getTime() + this.windowMs);

    // Audit v3 R6b-2 / MAJOR-2: Never write to RateLimitEntry during maintenance write-freeze
    if (isMaintenanceReadOnly()) {
      return { totalHits: 1, resetTime: nextReset };
    }

    try {
      this.assertConnected();

      // 1. Fast path: increment existing unexpired bucket
      const active = await this.model.findOneAndUpdate(
        { key: fullKey, expiresAt: { $gt: now } },
        { $inc: { totalHits: 1 } },
        { returnDocument: 'after', lean: true }
      );
      if (active) {
        return {
          totalHits: active.totalHits,
          resetTime: new Date(active.expiresAt),
        };
      }

      // 2. Cold or expired path: reset/create ONLY if absent or still expired so concurrent
      //    requests hit E11000 on the unique key index and fall through to atomic $inc below.
      try {
        const created = await this.model.findOneAndUpdate(
          { key: fullKey, expiresAt: { $lte: now } },
          { $set: { key: fullKey, totalHits: 1, expiresAt: nextReset } },
          { upsert: true, returnDocument: 'after', lean: true }
        );
        return {
          totalHits: created.totalHits,
          resetTime: new Date(created.expiresAt),
        };
      } catch (upsertErr) {
        if (!isDuplicateKeyError(upsertErr)) {
          throw upsertErr;
        }
        // Single retry when a concurrent request created the cold bucket first
        const retried = await this.model.findOneAndUpdate(
          { key: fullKey },
          { $inc: { totalHits: 1 } },
          { returnDocument: 'after', lean: true }
        );
        return {
          totalHits: retried ? retried.totalHits : 1,
          resetTime: retried && retried.expiresAt ? new Date(retried.expiresAt) : nextReset,
        };
      }
    } catch (err) {
      logger.warn(
        {
          component: 'rateLimiter',
          prefix: this.prefix,
          err,
        },
        'Rate limit store error; failing open'
      );
      throw err;
    }
  }

  /**
   * Decrements an active bucket without ever allowing totalHits to drop below 0.
   * @param {string} key
   */
  async decrement(key) {
    const fullKey = this.prefixKey(key);
    const now = new Date();
    try {
      this.assertConnected();
      await this.model.updateOne(
        { key: fullKey, expiresAt: { $gt: now }, totalHits: { $gt: 0 } },
        { $inc: { totalHits: -1 } }
      );
    } catch (err) {
      logger.warn(
        {
          component: 'rateLimiter',
          prefix: this.prefix,
          err,
        },
        'Rate limit store decrement error'
      );
    }
  }

  /**
   * Deletes a single bucket key.
   * @param {string} key
   */
  async resetKey(key) {
    const fullKey = this.prefixKey(key);
    try {
      this.assertConnected();
      await this.model.deleteOne({ key: fullKey });
    } catch (err) {
      logger.warn(
        {
          component: 'rateLimiter',
          prefix: this.prefix,
          err,
        },
        'Rate limit store resetKey error'
      );
    }
  }
}

module.exports = { MongooseRateLimitStore };
