// backend/utils/originValidator.js
const { logger } = require('./logger');

const LOCAL_DEV_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000'];

/**
 * Normalizes an origin/URL string into a lowercased origin (`scheme://host[:port]`).
 * Prepends `https://` if no http/https scheme is present (e.g. `finstat.vercel.app`).
 * Rejects `null`, `file://`, and malformed strings.
 */
const normalizeOriginEntry = (rawEntry) => {
  if (!rawEntry || typeof rawEntry !== 'string') return null;
  const trimmed = rawEntry.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed.toLowerCase() === 'null') return null;
  if (/^file:/i.test(trimmed)) return null;

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.origin || parsed.origin === 'null') return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
};

/**
 * Parses an incoming HTTP `Origin` or `Referer` header strictly.
 * Rejects `'null'`, `file://`, and malformed URLs.
 */
const parseHeaderOrigin = (rawHeader) => {
  if (!rawHeader || typeof rawHeader !== 'string') return null;
  const trimmed = rawHeader.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') return null;
  if (/^file:/i.test(trimmed)) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.origin || parsed.origin === 'null') return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
};

/**
 * Validates whether a regex pattern string is safe for origin matching:
 * - Must compile as a valid RegExp
 * - Must be anchored with `^` and `$`
 * - Must not contain overly broad host wildcards (`.*`, `.+`, or bare `*.vercel.app`)
 */
const isValidOriginPattern = (patternStr) => {
  if (!patternStr || typeof patternStr !== 'string') return false;
  const trimmed = patternStr.trim();
  if (!trimmed.startsWith('^') || !trimmed.endsWith('$')) return false;
  if (/\.\*|\.\+/.test(trimmed)) return false;
  if (/^\^?(?:https?:\\\/\\\/)?(?:\*|\\\*)\\?\.vercel\\?\.app\$?$/i.test(trimmed)) return false;
  try {
    new RegExp(trimmed, 'i');
    return true;
  } catch {
    return false;
  }
};

/**
 * Builds the normalized allowlist of exact origins and compiled RegExp patterns
 * from the provided environment object (defaults to `process.env`).
 */
const getAllowedOriginsConfig = (env = process.env) => {
  const exactOrigins = new Set();
  const patterns = [];

  const rawEntries = [];
  if (env.ALLOWED_ORIGINS) {
    rawEntries.push(
      ...String(env.ALLOWED_ORIGINS)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    );
  }
  if (env.CLIENT_URL) {
    rawEntries.push(
      ...String(env.CLIENT_URL)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    );
  }

  for (const entry of rawEntries) {
    const normalized = normalizeOriginEntry(entry);
    if (normalized) {
      exactOrigins.add(normalized);
    } else {
      logger.warn({ entry }, 'Ignoring invalid origin entry in ALLOWED_ORIGINS/CLIENT_URL');
    }
  }

  if (env.NODE_ENV !== 'production') {
    for (const devOrigin of LOCAL_DEV_ORIGINS) {
      exactOrigins.add(devOrigin);
    }
  }

  if (env.VERCEL_ENV === 'preview') {
    for (const vercelHost of [env.VERCEL_URL, env.VERCEL_BRANCH_URL]) {
      if (vercelHost) {
        const normalized = normalizeOriginEntry(vercelHost);
        if (normalized) exactOrigins.add(normalized);
      }
    }
  }

  if (env.ALLOWED_ORIGIN_PATTERNS) {
    const rawPatterns = String(env.ALLOWED_ORIGIN_PATTERNS)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    for (const pat of rawPatterns) {
      if (isValidOriginPattern(pat)) {
        patterns.push(new RegExp(pat, 'i'));
      } else {
        logger.warn({ pattern: pat }, 'Rejecting unsafe or unanchored origin pattern in ALLOWED_ORIGIN_PATTERNS');
      }
    }
  }

  return { exactOrigins, patterns };
};

/**
 * Returns true if the given normalized origin string is allowed.
 */
const isOriginAllowed = (rawOrigin, env = process.env) => {
  const parsed = parseHeaderOrigin(rawOrigin);
  if (!parsed) return false;

  const { exactOrigins, patterns } = getAllowedOriginsConfig(env);
  if (exactOrigins.has(parsed)) return true;

  return patterns.some((regex) => regex.test(parsed));
};

/**
 * Shared CORS options for `app.use(cors(corsOptions))` in `backend/server.js`.
 * Passes `!origin` (non-browser / server-to-server / same-origin) through cleanly.
 */
const corsOptions = {
  origin: (origin, callback) => {
    if (!origin) {
      return callback(null, true);
    }
    if (isOriginAllowed(origin)) {
      return callback(null, true);
    }
    logger.warn({ origin }, 'CORS blocked request from untrusted origin');
    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-auth-token', 'X-Request-Id', 'Idempotency-Key'],
  exposedHeaders: ['X-Request-Id', 'Idempotent-Replayed', 'Retry-After'],
};

/**
 * CSRF protection middleware for cookie-authenticated auth endpoints (`/refresh`, `/logout`).
 * - Rejects mismatched/malformed `Origin` or `Referer` whenever present.
 * - In `NODE_ENV === 'production'`, strictly rejects missing `Origin`/`Referer`
 *   whenever `refreshToken` cookie is present.
 */
const verifyRefreshOrigin = (req, res, next) => {
  const rawOrigin = req.headers.origin;
  const rawReferer = req.headers.referer;
  const hasRefreshCookie = Boolean(
    req.cookies?.refreshToken ||
    (req.headers.cookie && /(?:^|;\s*)refreshToken=/.test(req.headers.cookie))
  );

  if (rawOrigin !== undefined) {
    const parsedOrigin = parseHeaderOrigin(rawOrigin);
    if (!parsedOrigin || !isOriginAllowed(parsedOrigin)) {
      logger.warn(
        {
          requestId: req.requestId,
          method: req.method,
          path: req.originalUrl || req.path,
          reason: 'invalid_origin',
          origin: rawOrigin,
          refererOrigin: rawReferer ? parseHeaderOrigin(rawReferer) : null,
        },
        'CSRF check rejected request: untrusted Origin header'
      );
      return res.status(403).json({
        success: false,
        message: 'Forbidden: Untrusted request origin',
        msg: 'Forbidden: Untrusted request origin',
      });
    }
    return next();
  }

  if (rawReferer !== undefined) {
    const parsedReferer = parseHeaderOrigin(rawReferer);
    if (!parsedReferer || !isOriginAllowed(parsedReferer)) {
      logger.warn(
        {
          requestId: req.requestId,
          method: req.method,
          path: req.originalUrl || req.path,
          reason: 'invalid_referer',
          origin: null,
          refererOrigin: parsedReferer,
        },
        'CSRF check rejected request: untrusted Referer header'
      );
      return res.status(403).json({
        success: false,
        message: 'Forbidden: Untrusted request origin',
        msg: 'Forbidden: Untrusted request origin',
      });
    }
    return next();
  }

  if (process.env.NODE_ENV === 'production' && hasRefreshCookie) {
    logger.warn(
      {
        requestId: req.requestId,
        method: req.method,
        path: req.originalUrl || req.path,
        reason: 'missing_origin_and_referer',
        origin: null,
        refererOrigin: null,
      },
      'CSRF check rejected request: missing Origin and Referer headers in production'
    );
    return res.status(403).json({
      success: false,
      message: 'Forbidden: Origin or Referer header required',
      msg: 'Forbidden: Origin or Referer header required',
    });
  }

  return next();
};

module.exports = {
  normalizeOriginEntry,
  parseHeaderOrigin,
  isValidOriginPattern,
  getAllowedOriginsConfig,
  isOriginAllowed,
  corsOptions,
  verifyRefreshOrigin,
};
