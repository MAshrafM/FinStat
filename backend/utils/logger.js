// backend/utils/logger.js
const pino = require('pino');

const SENSITIVE_KEY_PATTERN = /^(authorization|cookie|set-cookie|password|currentpassword|newpassword|token|accesstoken|refreshtoken|temptoken|secret|totpsecret|pendingtotpsecret|backupcode|backupcodes|nationalid|amount|netpay|grosssalary|targetuserid)$/i;

/**
 * Cycle-safe recursive redaction helper.
 * - Converts Mongoose documents via toObject({ virtuals: false }) first.
 * - Preserves Error metadata (name, message, stack, statusCode, code).
 * - Redacts sensitive keys at arbitrary nesting depth.
 */
const redactSensitive = (input, seen = new WeakSet()) => {
  if (input === null || input === undefined) return input;

  if (typeof input !== 'object') return input;

  if (input instanceof Date) return input.toISOString();

  if (input instanceof RegExp) return input.toString();

  if (Buffer.isBuffer(input)) return '[REDACTED_BUFFER]';

  if (input instanceof Error) {
    return {
      name: input.name,
      message: input.message,
      stack: input.stack,
      ...(input.statusCode !== undefined ? { statusCode: input.statusCode } : {}),
      ...(input.code !== undefined ? { code: input.code } : {}),
    };
  }

  if (seen.has(input)) {
    return '[Circular]';
  }
  seen.add(input);

  // Convert Mongoose documents safely to plain objects
  let target = input;
  if (typeof target.toObject === 'function') {
    try {
      const plain = target.toObject({ virtuals: false });
      if (plain && typeof plain === 'object' && plain !== target) {
        if (seen.has(plain)) return '[Circular]';
        seen.add(plain);
        target = plain;
      }
    } catch {
      return '[Unserializable]';
    }
  }

  if (Array.isArray(target)) {
    return target.map((item) => redactSensitive(item, seen));
  }

  const sanitized = {};
  for (const [key, value] of Object.entries(target)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      sanitized[key] = '[REDACTED]';
    } else if (value && typeof value === 'object') {
      sanitized[key] = redactSensitive(value, seen);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
};

const baseLogger = pino({
  level: process.env.LOG_LEVEL || (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
  base: { service: 'finstat-backend' },
  timestamp: pino.stdTimeFunctions.isoTime,
});

const wrapLogMethod = (level) => (objOrMsg, msg) => {
  if (typeof objOrMsg === 'string') {
    baseLogger[level](objOrMsg);
    return;
  }
  const redacted = redactSensitive(objOrMsg);
  if (msg !== undefined) {
    baseLogger[level](redacted, msg);
  } else {
    baseLogger[level](redacted);
  }
};

const logger = {
  info: wrapLogMethod('info'),
  warn: wrapLogMethod('warn'),
  error: wrapLogMethod('error'),
  debug: wrapLogMethod('debug'),
  fatal: wrapLogMethod('fatal'),
  child: (bindings) => baseLogger.child(redactSensitive(bindings)),
};

module.exports = {
  logger,
  redactSensitive,
  SENSITIVE_KEY_PATTERN,
};
