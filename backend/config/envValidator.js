// backend/config/envValidator.js
const { z } = require('zod');
const path = require('path');
const { logger } = require('../utils/logger');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  MONGO_URI: z.string().min(1, 'MONGO_URI is required'),
  MONGO_MAX_POOL_SIZE: z.coerce.number().int().min(1).max(100).optional(),
  JWT_SECRET: z.string().refine((val) => {
    if (process.env.NODE_ENV === 'production') return val.length >= 32;
    return val.length >= 8;
  }, { message: 'JWT_SECRET must be at least 32 characters in production (8 in dev/test)' }),
  CRON_SECRET: z.string().min(16, 'CRON_SECRET must be at least 16 characters'),
  ENCRYPTION_KEY: z.string().refine((val) => {
    try {
      const buf = Buffer.from(val, 'base64');
      return buf.length === 32;
    } catch {
      return false;
    }
  }, { message: 'ENCRYPTION_KEY must be a valid 32-byte base64-encoded string for AES-256' }),
  REFRESH_TOKEN_SECRET: z.string().optional(),
  JWT_EXPIRES_IN: z.string().optional(),
  ALLOWED_ORIGINS: z.string().optional(),
  CLIENT_URL: z.string().optional(),
  ALLOWED_ORIGIN_PATTERNS: z.string().optional(),
  ENABLE_SOFT_DELETE_HOOKS: z.enum(['true', 'false']).optional(),
  USE_CANONICAL_NET_WORTH: z.enum(['true', 'false']).optional(),
  RATE_LIMIT_STORE: z.enum(['mongo', 'memory']).optional(),
  GLOBAL_RATE_LIMIT_MAX: z.coerce.number().int().positive().optional(),
  GLOBAL_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().optional(),
  ENABLE_GLOBAL_RATE_LIMIT: z.enum(['true', 'false']).optional(),
  DISABLE_RATE_LIMIT: z.enum(['true', 'false']).optional(),
  SLOW_QUERY_THRESHOLD_MS: z.coerce.number().int().min(0).optional(),
}).superRefine((data, ctx) => {
  if (data.NODE_ENV === 'production') {
    const hasAllowedOrigins = Boolean(data.ALLOWED_ORIGINS && data.ALLOWED_ORIGINS.trim());
    const hasClientUrl = Boolean(data.CLIENT_URL && data.CLIENT_URL.trim());
    if (!hasAllowedOrigins && !hasClientUrl) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ALLOWED_ORIGINS'],
        message: 'In production, at least one of ALLOWED_ORIGINS or CLIENT_URL must be configured for CORS and CSRF origin enforcement',
      });
    }
  }

  if (data.ALLOWED_ORIGIN_PATTERNS && data.ALLOWED_ORIGIN_PATTERNS.trim()) {
    const patterns = data.ALLOWED_ORIGIN_PATTERNS.split(',').map((p) => p.trim()).filter(Boolean);
    for (const pattern of patterns) {
      if (!pattern.startsWith('^') || !pattern.endsWith('$')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ALLOWED_ORIGIN_PATTERNS'],
          message: `Origin pattern "${pattern}" must be anchored with ^ and $`,
        });
        continue;
      }
      if (/\.\*|\.\+/.test(pattern) || /^\^?(?:https?:\\\/\\\/)?(?:\*|\\\*)\\?\.vercel\\?\.app\$?$/i.test(pattern)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ALLOWED_ORIGIN_PATTERNS'],
          message: `Origin pattern "${pattern}" uses an overly broad wildcard`,
        });
        continue;
      }
      try {
        new RegExp(pattern, 'i');
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ALLOWED_ORIGIN_PATTERNS'],
          message: `Origin pattern "${pattern}" is not a valid regular expression`,
        });
      }
    }
  }
});

const validateEnv = (customEnv = process.env) => {
  const result = envSchema.safeParse(customEnv);
  if (!result.success) {
    logger.error(
      {
        issues: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      'FATAL: Environment validation failed'
    );
    if (process.env.NODE_ENV !== 'test') {
      process.exit(1);
    }
    throw new Error('Environment validation failed');
  }
  return result.data;
};

module.exports = { validateEnv, envSchema };
