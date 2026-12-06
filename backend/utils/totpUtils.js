// backend/utils/totpUtils.js
const speakeasy = require('speakeasy');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
require('dotenv').config();

/**
 * Generates a new TOTP secret (base32) for manual entry.
 */
const generateSecret = () => {
  const secret = speakeasy.generateSecret({ length: 20, name: 'FinStat' });
  return {
    secret: secret.base32,
    otpauth_url: secret.otpauth_url,
  };
};

/**
 * Derives and validates the 32-byte AES-256 encryption key from ENCRYPTION_KEY.
 */
const getEncryptionKey = () => {
  const raw = process.env.ENCRYPTION_KEY;
  if (!raw || typeof raw !== 'string') {
    throw new Error('ENCRYPTION_KEY is not configured');
  }
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new Error('ENCRYPTION_KEY must decode to exactly 32 bytes for AES-256');
  }
  return key;
};

/**
 * Verifies a 6-digit TOTP code against a plaintext secret with 1-step window drift
 * and returns the matched 30-second timestep for monotonic replay protection.
 */
const verifyCodeWithTimestep = (secret, code, nowSec = Math.floor(Date.now() / 1000)) => {
  if (!secret || !code) {
    return { valid: false, matchedTimestep: null };
  }
  const result = speakeasy.totp.verifyDelta({
    secret,
    encoding: 'base32',
    token: String(code).trim(),
    window: 1, // allow 1 step (±30s) drift
    time: nowSec,
  });

  if (!result || typeof result.delta !== 'number') {
    return { valid: false, matchedTimestep: null };
  }

  return {
    valid: true,
    matchedTimestep: Math.floor(nowSec / 30) + result.delta,
  };
};

/**
 * Verifies a 6-digit TOTP code against a plaintext secret with 1-step window drift.
 */
const verifyCode = (secret, code) => {
  if (!secret || !code) return false;
  return speakeasy.totp.verifyDelta({
    secret,
    encoding: 'base32',
    token: String(code).trim(),
    window: 1, // allow 1 step (±30s) drift
  });
};

/**
 * Encrypts a plain TOTP secret using AES-256-GCM (authenticated encryption).
 * Output format: gcm:v1:<iv_hex>:<tag_hex>:<ciphertext_hex>
 */
const encryptSecret = (plainSecret) => {
  if (!plainSecret) return null;
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  let encrypted = cipher.update(plainSecret, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  return `gcm:v1:${iv.toString('hex')}:${authTag}:${encrypted}`;
};

/**
 * Decrypts an encrypted TOTP secret.
 * Supports authenticated AES-256-GCM (`gcm:v1:<iv>:<tag>:<ciphertext>`)
 * and backwards-compatible legacy AES-256-CBC (`<iv>:<ciphertext>`).
 * Returns null cleanly on malformed, corrupted, or tampered ciphertext.
 */
const decryptSecret = (encryptedSecret) => {
  if (!encryptedSecret || typeof encryptedSecret !== 'string' || !encryptedSecret.includes(':')) {
    return null;
  }

  try {
    const key = getEncryptionKey();

    if (encryptedSecret.startsWith('gcm:v1:')) {
      const parts = encryptedSecret.split(':');
      if (parts.length !== 5) return null;
      const [, , ivHex, tagHex, ciphertextHex] = parts;
      if (!ivHex || !tagHex || !ciphertextHex) return null;

      const iv = Buffer.from(ivHex, 'hex');
      const authTag = Buffer.from(tagHex, 'hex');
      if (iv.length !== 12 || authTag.length !== 16) return null;

      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      let decrypted = decipher.update(ciphertextHex, 'hex', 'utf8');
      decrypted += decipher.final('utf8');
      return decrypted;
    }

    // Legacy AES-256-CBC fallback (<iv_hex>:<ciphertext_hex>)
    const parts = encryptedSecret.split(':');
    if (parts.length !== 2) return null;
    const [ivHex, encrypted] = parts;
    if (!ivHex || !encrypted) return null;

    const iv = Buffer.from(ivHex, 'hex');
    if (iv.length !== 16) return null;

    const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch {
    return null;
  }
};

/**
 * Generates 10 single-use backup codes (8 hex chars uppercase), returns plain and bcrypt-hashed.
 */
const generateBackupCodes = async (count = 10) => {
  const codes = [];
  for (let i = 0; i < count; i++) {
    const code = crypto.randomBytes(4).toString('hex').toUpperCase(); // 8 chars
    codes.push(code);
  }
  // Hash each code with bcrypt (10 rounds)
  const hashed = await Promise.all(codes.map((code) => bcrypt.hash(code, 10)));
  return { plain: codes, hashed };
};

module.exports = {
  generateSecret,
  verifyCode,
  verifyCodeWithTimestep,
  encryptSecret,
  decryptSecret,
  generateBackupCodes,
};
