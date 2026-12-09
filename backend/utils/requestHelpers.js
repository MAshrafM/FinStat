/**
 * Safe accessor for validated request data with fallback to raw request properties.
 * 
 * @param {import('express').Request} req - Express request object
 * @param {'body' | 'query' | 'params'} location - Location to retrieve ('body', 'query', or 'params')
 * @returns {*} The validated data or raw data
 */
const getValidated = (req, location = 'body') => {
  return req.validatedData?.[location] ?? req[location];
};

/**
 * Escapes special regular expression characters in a string to prevent regex injection.
 * Trims whitespace and handles non-string inputs safely.
 *
 * @param {string} str - Raw input string to escape
 * @returns {string} Escaped string safe for RegExp or MongoDB $regex queries
 */
const escapeRegex = (str) => {
  if (typeof str !== 'string') return '';
  return str.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

/**
 * Resolves client IP using Express's `req.ip` (which honors `trust proxy`)
 * instead of trusting client-spoofable `x-forwarded-for` headers directly.
 *
 * @param {import('express').Request} req - Express request object
 * @returns {string} Resolved client IP address or 'unknown'
 */
const getClientIp = (req) => req?.ip || req?.socket?.remoteAddress || 'unknown';

/**
 * Clamps a list `limit` query parameter safely into [1, maxLimit], falling back to `defaultLimit`
 * when omitted, non-numeric, or <= 0 (Phase A2-4b: AUD2-DB-018).
 *
 * @param {string|number|undefined} rawLimit
 * @param {number} [defaultLimit=500]
 * @param {number} [maxLimit=1000]
 * @returns {number}
 */
const clampListLimit = (rawLimit, defaultLimit = 500, maxLimit = 1000) => {
  const parsed = Number.parseInt(rawLimit, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return defaultLimit;
  }
  return Math.max(1, Math.min(parsed, maxLimit));
};

module.exports = { getValidated, escapeRegex, getClientIp, clampListLimit };

