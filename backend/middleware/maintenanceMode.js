// backend/middleware/maintenanceMode.js
const { AppError } = require('../utils/errors');
const { logger } = require('../utils/logger');

const MUTATING_HTTP_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Returns true when the continuous maintenance write-freeze is active (`MAINTENANCE_READ_ONLY=true`).
 * Evaluated dynamically per call so tests and operational toggles take effect immediately.
 * @returns {boolean}
 */
const isMaintenanceReadOnly = () => process.env.MAINTENANCE_READ_ONLY === 'true';

/**
 * Express middleware enforcing a strict fail-closed write-freeze across all mutating HTTP routes
 * (including auth login/refresh so zero writes occur to RefreshToken/LoginAudit/User).
 * Must be mounted BEFORE DB-backed rate limiters and all /api/* routes (Audit v3 R6b-2, MAJOR-1, MAJOR-2).
 */
const maintenanceWriteFreezeMiddleware = (req, res, next) => {
  if (!isMaintenanceReadOnly()) {
    return next();
  }

  const method = String(req.method || 'GET').toUpperCase();
  if (!MUTATING_HTTP_METHODS.has(method)) {
    return next();
  }

  logger.warn(
    {
      module: 'maintenanceMode',
      action: 'httpBlocked',
      method,
      path: (req.originalUrl || req.path || '').split('?')[0],
      requestId: req.requestId || null,
    },
    'Blocked mutating HTTP request during maintenance write-freeze'
  );

  return res.status(503).json({
    success: false,
    statusCode: 503,
    code: 'MAINTENANCE_READ_ONLY',
    message:
      'FinStat is temporarily in read-only maintenance mode. Please try again shortly.',
    msg: 'FinStat is temporarily in read-only maintenance mode. Please try again shortly.',
  });
};

/**
 * Guard for non-HTTP write entrypoints (Vercel cron jobs, statement imports, webhooks, CLI scripts).
 * Throws a structured 503 error unless `allowDuringFreeze: true` is explicitly passed (for controlled cutover backfill).
 *
 * @param {string} [context='operation']
 * @param {{ allowDuringFreeze?: boolean }} [options]
 */
const assertNotMaintenanceReadOnly = (context = 'operation', { allowDuringFreeze = false } = {}) => {
  if (!isMaintenanceReadOnly() || allowDuringFreeze) {
    return;
  }

  logger.warn(
    {
      module: 'maintenanceMode',
      action: 'operationBlocked',
      context,
    },
    'Blocked non-HTTP write operation during maintenance write-freeze'
  );

  const err = new AppError(
    `Operation "${context}" blocked: MAINTENANCE_READ_ONLY write-freeze is active`,
    503
  );
  err.code = 'MAINTENANCE_READ_ONLY';
  throw err;
};

module.exports = {
  MUTATING_HTTP_METHODS,
  isMaintenanceReadOnly,
  maintenanceWriteFreezeMiddleware,
  assertNotMaintenanceReadOnly,
};
