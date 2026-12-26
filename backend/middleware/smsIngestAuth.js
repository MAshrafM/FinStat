// backend/middleware/smsIngestAuth.js
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const User = require('../models/User');
const { UnauthorizedError } = require('../utils/errors');

const TOKEN_PREFIX = 'fs_sms_';

const hashIngestToken = (plaintextToken) =>
  crypto.createHash('sha256').update(String(plaintextToken)).digest('hex');

const generatePlaintextIngestToken = () =>
  `${TOKEN_PREFIX}${crypto.randomBytes(32).toString('hex')}`;

/**
 * Dedicated per-token/IP rate limiter for POST /api/sms-ingest/receive (30 req / 15 min).
 * Prevents inbox flooding if a phone token is compromised.
 */
const smsIngestRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { keyGeneratorIpFallback: false },
  skip: () => process.env.NODE_ENV === 'test' && process.env.ENABLE_SMS_RATE_LIMIT_TEST !== 'true',
  keyGenerator: (req) => {
    const rawToken = req.header('X-SMS-Ingest-Token');
    if (rawToken && typeof rawToken === 'string') {
      return `sms_tok_${hashIngestToken(rawToken).slice(0, 16)}`;
    }
    return `sms_ip_${req.ip || 'unknown'}`;
  },
  message: {
    msg: 'Too many SMS ingest requests. Please try again later.',
  },
});

/**
 * Authenticates POST /api/sms-ingest/receive exclusively via `X-SMS-Ingest-Token`.
 * Strictly scoped: never issues JWTs and never grants access to any other route.
 */
async function authenticateSmsIngestToken(req, res, next) {
  try {
    const rawToken = req.header('X-SMS-Ingest-Token');
    if (!rawToken || typeof rawToken !== 'string' || !rawToken.startsWith(TOKEN_PREFIX)) {
      return next(new UnauthorizedError('Missing or invalid SMS ingest token'));
    }

    const tokenHash = hashIngestToken(rawToken.trim());
    const user = await User.findOne({ smsIngestTokenHash: tokenHash })
      .select('_id username role smsIngestTokenHash')
      .lean();

    if (!user || !user.smsIngestTokenHash) {
      return next(new UnauthorizedError('Invalid or revoked SMS ingest token'));
    }

    const storedBuf = Buffer.from(user.smsIngestTokenHash, 'hex');
    const providedBuf = Buffer.from(tokenHash, 'hex');
    if (storedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(storedBuf, providedBuf)) {
      return next(new UnauthorizedError('Invalid or revoked SMS ingest token'));
    }

    req.smsIngestUser = {
      id: user._id,
      role: user.role,
    };
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  TOKEN_PREFIX,
  hashIngestToken,
  generatePlaintextIngestToken,
  smsIngestRateLimiter,
  authenticateSmsIngestToken,
};
