// backend/tests/unit/securityContainment.test.js
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const speakeasy = require('speakeasy');

// Ensure required test secrets are present before importing utils
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_must_be_at_least_32_characters_long';
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || crypto.randomBytes(32).toString('base64');

const {
  encryptSecret,
  decryptSecret,
  verifyCodeWithTimestep,
  generateSecret,
} = require('../../utils/totpUtils');
const {
  generateAccessToken,
  generateTokenFamilyId,
} = require('../../utils/tokenUtils');
const authorize = require('../../middleware/authorize');
const { blockDelegatedSession } = authorize;
const {
  normalizeOriginEntry,
  isOriginAllowed,
  verifyRefreshOrigin,
} = require('../../utils/originValidator');
const { redactSensitive } = require('../../utils/logger');
const { sanitizeBackupUserDoc } = require('../../utils/backupExporter');
const { envSchema } = require('../../config/envValidator');

describe('Phase A2-1a Security Containment Unit Tests', () => {
  describe('totpUtils — AES-256-GCM, legacy CBC fallback & timestep verification', () => {
    it('encrypts with gcm:v1 format and round-trips cleanly', () => {
      const { secret } = generateSecret();
      const encrypted = encryptSecret(secret);
      expect(encrypted.startsWith('gcm:v1:')).toBe(true);
      expect(encrypted.split(':')).toHaveLength(5);
      expect(decryptSecret(encrypted)).toBe(secret);
    });

    it('returns null cleanly on tampered GCM auth tag or ciphertext', () => {
      const encrypted = encryptSecret('JBSWY3DPEHPK3PXP');
      const parts = encrypted.split(':');
      // Flip last hex char of auth tag
      const badTag = parts[3].slice(0, -1) + (parts[3].endsWith('a') ? 'b' : 'a');
      const tampered = [parts[0], parts[1], parts[2], badTag, parts[4]].join(':');
      expect(decryptSecret(tampered)).toBeNull();
      expect(decryptSecret('not-a-valid-ciphertext')).toBeNull();
      expect(decryptSecret(null)).toBeNull();
    });

    it('supports backwards-compatible legacy AES-256-CBC decryption', () => {
      const key = Buffer.from(process.env.ENCRYPTION_KEY, 'base64');
      const iv = crypto.randomBytes(16);
      const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
      let enc = cipher.update('LEGACYSECRET1234', 'utf8', 'hex');
      enc += cipher.final('hex');
      const legacyPayload = `${iv.toString('hex')}:${enc}`;
      expect(decryptSecret(legacyPayload)).toBe('LEGACYSECRET1234');
    });

    it('verifyCodeWithTimestep returns matchedTimestep on valid code and null on invalid code', () => {
      const { secret } = generateSecret();
      const fixedNow = 1700000100;
      const validCode = speakeasy.totp({ secret, encoding: 'base32', time: fixedNow });

      const ok = verifyCodeWithTimestep(secret, validCode, fixedNow);
      expect(ok.valid).toBe(true);
      expect(ok.matchedTimestep).toBe(Math.floor(fixedNow / 30));

      const bad = verifyCodeWithTimestep(secret, '000000', fixedNow);
      expect(bad).toEqual({ valid: false, matchedTimestep: null });
    });
  });

  describe('tokenUtils — role clamping & explicit delegation claims', () => {
    it('clamps delegated admin to manager and serializes delegation metadata', () => {
      const token = generateAccessToken(
        { _id: '507f1f77bcf86cd799439011', username: 'owner_admin', role: 'admin' },
        { delegatedFrom: '507f1f77bcf86cd799439012', permissions: 'full_access' }
      );
      const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
      expect(decoded.user.role).toBe('manager');
      expect(decoded.user.isDelegatedSession).toBe(true);
      expect(decoded.user.delegatedFrom).toBe('507f1f77bcf86cd799439012');
      expect(decoded.user.delegationPermissions).toBe('full_access');
    });

    it('serializes non-delegated claims explicitly with native role', () => {
      const token = generateAccessToken({
        _id: '507f1f77bcf86cd799439011',
        username: 'primary_admin',
        role: 'admin',
      });
      const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
      expect(decoded.user.role).toBe('admin');
      expect(decoded.user.isDelegatedSession).toBe(false);
      expect(decoded.user.delegatedFrom).toBeNull();
      expect(decoded.user.delegationPermissions).toBeNull();
    });

    it('generates unique UUID familyIds', () => {
      const a = generateTokenFamilyId();
      const b = generateTokenFamilyId();
      expect(a).not.toBe(b);
      expect(a).toMatch(/^[0-9a-f-]{36}$/i);
    });
  });

  describe('authorize & blockDelegatedSession', () => {
    const makeRes = () => {
      const res = {};
      res.status = jest.fn().mockReturnValue(res);
      res.json = jest.fn().mockReturnValue(res);
      return res;
    };

    it('blocks delegated sessions via blockDelegatedSession', () => {
      const res = makeRes();
      const next = jest.fn();
      blockDelegatedSession({ user: { isDelegatedSession: true } }, res, next);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(next).not.toHaveBeenCalled();
    });

    it('blocks delegated sessions on authorize("admin") and authorize(["admin"])', () => {
      for (const mw of [authorize('admin'), authorize(['admin'])]) {
        const res = makeRes();
        const next = jest.fn();
        mw({ user: { role: 'admin', isDelegatedSession: true } }, res, next);
        expect(res.status).toHaveBeenCalledWith(403);
        expect(next).not.toHaveBeenCalled();
      }
    });
  });

  describe('originValidator — URL normalization, patterns & CSRF middleware', () => {
    it('normalizes schemeless and trailing-slash origins and rejects null/file', () => {
      expect(normalizeOriginEntry('finstat.vercel.app/')).toBe('https://finstat.vercel.app');
      expect(normalizeOriginEntry('https://App.FinStat.com///')).toBe('https://app.finstat.com');
      expect(normalizeOriginEntry('null')).toBeNull();
      expect(normalizeOriginEntry('file:///etc/passwd')).toBeNull();
    });

    it('supports comma-separated ALLOWED_ORIGINS, preview VERCEL_URL, and anchored patterns', () => {
      const env = {
        NODE_ENV: 'production',
        ALLOWED_ORIGINS: 'https://finstat.app, https://admin.finstat.app/',
        VERCEL_ENV: 'preview',
        VERCEL_URL: 'finstat-git-feature-team.vercel.app',
        ALLOWED_ORIGIN_PATTERNS: '^https://finstat-[a-z0-9-]+\\.vercel\\.app$',
      };
      expect(isOriginAllowed('https://finstat.app', env)).toBe(true);
      expect(isOriginAllowed('https://admin.finstat.app', env)).toBe(true);
      expect(isOriginAllowed('https://finstat-git-feature-team.vercel.app', env)).toBe(true);
      expect(isOriginAllowed('https://finstat-pr42.vercel.app', env)).toBe(true);
      expect(isOriginAllowed('https://evil.com', env)).toBe(false);
    });

    it('rejects untrusted Origin header with 403 in verifyRefreshOrigin', () => {
      const req = {
        method: 'POST',
        originalUrl: '/api/auth/refresh',
        headers: { origin: 'https://attacker.example' },
        cookies: { refreshToken: 'abc' },
      };
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
      const next = jest.fn();
      verifyRefreshOrigin(req, res, next);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('logger.redactSensitive — recursive, cycle-safe, Mongoose-safe', () => {
    it('redacts sensitive fields recursively and handles circular references & Mongoose docs', () => {
      const cyclic = {
        username: 'alice',
        password: 'secret-password',
        nested: {
          authorization: 'Bearer xyz',
          netPay: 50000,
          pendingTotpSecret: 'gcm:v1:abc',
        },
      };
      cyclic.self = cyclic;

      const fakeMongooseDoc = {
        toObject: () => ({ username: 'bob', nationalId: '29901011234567', amount: 1200 }),
      };

      const clean = redactSensitive({ cyclic, doc: fakeMongooseDoc, err: new Error('boom') });
      expect(clean.cyclic.password).toBe('[REDACTED]');
      expect(clean.cyclic.nested.authorization).toBe('[REDACTED]');
      expect(clean.cyclic.nested.netPay).toBe('[REDACTED]');
      expect(clean.cyclic.nested.pendingTotpSecret).toBe('[REDACTED]');
      expect(clean.cyclic.self).toBe('[Circular]');
      expect(clean.doc.nationalId).toBe('[REDACTED]');
      expect(clean.doc.amount).toBe('[REDACTED]');
      expect(clean.err.message).toBe('boom');
    });
  });

  describe('backupExporter.sanitizeBackupUserDoc', () => {
    it('strips all 2FA fields and forces totpEnabled: false', () => {
      const sanitized = sanitizeBackupUserDoc({
        username: 'alice',
        totpEnabled: true,
        totpSecret: 'gcm:v1:123',
        pendingTotpSecret: 'gcm:v1:456',
        pendingTotpExpiresAt: new Date(),
        lastTotpTimestep: 999999,
        backupCodes: ['hash1'],
      });
      expect(sanitized.totpEnabled).toBe(false);
      expect(sanitized.totpSecret).toBeUndefined();
      expect(sanitized.pendingTotpSecret).toBeUndefined();
      expect(sanitized.pendingTotpExpiresAt).toBeUndefined();
      expect(sanitized.lastTotpTimestep).toBeUndefined();
      expect(sanitized.backupCodes).toBeUndefined();
    });
  });

  describe('envValidator — production origin requirements', () => {
    const baseProdEnv = {
      NODE_ENV: 'production',
      PORT: 5000,
      MONGO_URI: 'mongodb://localhost:27017/finstat',
      JWT_SECRET: 'a_very_long_production_jwt_secret_over_32_chars',
      CRON_SECRET: 'a_long_cron_secret_16_chars',
      ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
    };

    it('fails in production if neither ALLOWED_ORIGINS nor CLIENT_URL is set', () => {
      const parsed = envSchema.safeParse(baseProdEnv);
      expect(parsed.success).toBe(false);
    });

    it('rejects unanchored or wildcard ALLOWED_ORIGIN_PATTERNS', () => {
      const parsed = envSchema.safeParse({
        ...baseProdEnv,
        CLIENT_URL: 'https://finstat.app',
        ALLOWED_ORIGIN_PATTERNS: 'https://.*\\.vercel\\.app',
      });
      expect(parsed.success).toBe(false);
    });
  });
});
