// backend/middleware/idempotency.js
const crypto = require('crypto');
const IdempotencyRecord = require('../models/IdempotencyRecord');
const { getValidated } = require('../utils/requestHelpers');
const { BadRequestError } = require('../utils/errors');
const { logger } = require('../utils/logger');

const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;
const STALE_LOCK_MS = 120_000;

/**
 * Recursively sorts object keys for deterministic JSON serialization.
 */
function canonicalize(value) {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === 'object') {
    if (typeof value.toHexString === 'function') {
      return value.toHexString();
    }
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      const v = value[key];
      if (v !== undefined) {
        sorted[key] = canonicalize(v);
      }
    }
    return sorted;
  }
  return value;
}

function computeRequestHash(req) {
  const body = getValidated(req, 'body') ?? req.body ?? {};
  const payload = canonicalize({
    method: req.method,
    path: `${req.baseUrl || ''}${req.path || ''}`,
    body,
  });
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function isDuplicateKeyError(err) {
  return Boolean(
    err &&
      (err.code === 11000 ||
        err.codeName === 'DuplicateKey' ||
        (err.message && err.message.includes('E11000')))
  );
}

/**
 * HTTP Idempotency-Key middleware.
 * Must be mounted AFTER `auth` (needs `req.effectiveUserId`) and AFTER `validate(...)`
 * (needs Zod-transformed `req.validated.body`).
 *
 * Optional-but-enforced-when-present: requests without `Idempotency-Key` pass through untouched.
 */
const idempotencyMiddleware = async (req, res, next) => {
  const rawKey = req.get('Idempotency-Key');
  if (rawKey === undefined || rawKey === null || rawKey === '') {
    return next();
  }

  const key = String(rawKey).trim();
  if (!IDEMPOTENCY_KEY_REGEX.test(key)) {
    return next(new BadRequestError('Invalid Idempotency-Key header format'));
  }

  const userId = req.effectiveUserId || req.user?.id;
  if (!userId) {
    return next();
  }

  const requestHash = computeRequestHash(req);
  const routePath = `${req.baseUrl || ''}${req.path || ''}`;

  let claimedRecord = null;
  try {
    claimedRecord = await IdempotencyRecord.create({
      user: userId,
      key,
      method: req.method,
      path: routePath,
      requestHash,
      state: 'in_progress',
      lockedAt: new Date(),
    });
  } catch (err) {
    if (!isDuplicateKeyError(err)) {
      return next(err);
    }

    const existing = await IdempotencyRecord.findOne({ user: userId, key });
    if (!existing) {
      // Transient race with TTL/cleanup; try one fresh claim
      try {
        claimedRecord = await IdempotencyRecord.create({
          user: userId,
          key,
          method: req.method,
          path: routePath,
          requestHash,
          state: 'in_progress',
          lockedAt: new Date(),
        });
      } catch (retryErr) {
        if (!isDuplicateKeyError(retryErr)) return next(retryErr);
        res.set('Retry-After', '1');
        return res.status(409).json({
          success: false,
          message: 'A request with this Idempotency-Key is already in progress',
        });
      }
    } else {
      if (existing.requestHash !== requestHash) {
        return res.status(422).json({
          success: false,
          message: 'Idempotency-Key reused with a different request payload',
        });
      }

      if (existing.state === 'completed') {
        res.set('Idempotent-Replayed', 'true');
        return res.status(existing.statusCode || 200).json(existing.responseBody);
      }

      const staleCutoff = new Date(Date.now() - STALE_LOCK_MS);
      const reclaimed = await IdempotencyRecord.findOneAndUpdate(
        {
          _id: existing._id,
          state: 'in_progress',
          lockedAt: { $lte: staleCutoff },
        },
        { $set: { lockedAt: new Date() } },
        { new: true }
      );

      if (!reclaimed) {
        res.set('Retry-After', '1');
        return res.status(409).json({
          success: false,
          message: 'A request with this Idempotency-Key is already in progress',
        });
      }
      claimedRecord = reclaimed;
    }
  }

  const recordId = claimedRecord._id;
  let txCompleted = false;
  let fallbackCompleted = false;
  let cleanedUp = false;

  const cleanupInProgress = async () => {
    if (cleanedUp) return;
    cleanedUp = true;
    try {
      await IdempotencyRecord.deleteOne({ _id: recordId, state: 'in_progress' });
    } catch (cleanupErr) {
      logger.warn({ err: cleanupErr, recordId: String(recordId) }, 'Failed to clean up in_progress idempotency record');
    }
  };

  /**
   * Atomically marks the idempotency record completed inside the caller's MongoDB transaction.
   */
  res.locals.completeIdempotency = async (session, statusCode, body) => {
    txCompleted = false;
    const normalized = body === undefined ? null : JSON.parse(JSON.stringify(body));
    await IdempotencyRecord.updateOne(
      { _id: recordId },
      {
        $set: {
          state: 'completed',
          statusCode: statusCode || 200,
          responseBody: normalized,
          completedAt: new Date(),
        },
      },
      session ? { session } : undefined
    );
    txCompleted = true;
  };

  const originalJson = res.json.bind(res);
  res.json = (body) => {
    const status = res.statusCode || 200;
    if (status < 400 && !txCompleted && !fallbackCompleted) {
      const normalized = body === undefined ? null : JSON.parse(JSON.stringify(body));
      return IdempotencyRecord.findOneAndUpdate(
        { _id: recordId, state: 'in_progress' },
        {
          $set: {
            state: 'completed',
            statusCode: status,
            responseBody: normalized,
            completedAt: new Date(),
          },
        }
      )
        .then(() => {
          fallbackCompleted = true;
          return originalJson(body);
        })
        .catch((err) => {
          logger.warn({ err, recordId: String(recordId) }, 'Failed to persist idempotency fallback response');
          return originalJson(body);
        });
    }
    return originalJson(body);
  };

  res.on('finish', () => {
    if (res.statusCode >= 400 || (!txCompleted && !fallbackCompleted)) {
      cleanupInProgress();
    }
  });

  res.on('close', () => {
    if (!res.writableEnded) {
      cleanupInProgress();
    }
  });

  return next();
};

module.exports = idempotencyMiddleware;
