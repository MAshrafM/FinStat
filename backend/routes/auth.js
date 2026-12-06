// backend/routes/auth.js
const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const User = require('../models/User');
const RefreshToken = require('../models/RefreshToken');
const LoginAudit = require('../models/LoginAudit');

const auth = require('../middleware/auth');
const { blockDelegatedSession } = require('../middleware/authorize');
const validate = require('../middleware/validate');
const { authRateLimiter } = require('../middleware/rateLimiter');
const { verifyRefreshOrigin } = require('../utils/originValidator');
const asyncHandler = require('../utils/asyncHandler');
const { UnauthorizedError, BadRequestError, NotFoundError } = require('../utils/errors');
const { getValidated } = require('../utils/requestHelpers');

const {
  generateSecret,
  verifyCodeWithTimestep,
  encryptSecret,
  decryptSecret,
  generateBackupCodes,
} = require('../utils/totpUtils');

const {
  generateAccessToken,
  generateTokenFamilyId,
  generateRefreshToken,
  generateTemp2FAToken,
  getRefreshTokenExpiresAt,
  hashToken,
} = require('../utils/tokenUtils');

const { logAudit } = require('../utils/auditLogger');

const {
  loginSchema,
  twoFALoginSchema,
  verifySetupSchema,
  disable2FASchema,
} = require('../validationSchemas/authSchemas');

require('dotenv').config();

const REFRESH_GRACE_WINDOW_MS = 10 * 1000; // 10-second read-only multi-tab grace window
const PENDING_2FA_TTL_MS = 10 * 60 * 1000; // 10-minute 2FA enrollment TTL

const getClientIp = (req) => {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
};

const getCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
  path: '/',
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
});

const getClearCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
  path: '/',
});

const extractOptionalUser = (req) => {
  let token = req.header('x-auth-token');
  if (!token && req.header('authorization')) {
    const authHeader = req.header('authorization');
    token = authHeader.startsWith('Bearer ')
      ? authHeader.substring(7).trim()
      : authHeader.trim();
  }
  if (!token) return null;

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    if (!decoded.user || decoded.user.temp2FA) return null;
    return decoded.user;
  } catch {
    return null;
  }
};

const resolveEffectiveRole = (user, sessionMeta = null) => {
  const isDelegated = Boolean(sessionMeta?.isDelegatedSession);
  if (!isDelegated) {
    return user.role || 'viewer';
  }
  if (sessionMeta.role) {
    return sessionMeta.role === 'admin' ? 'manager' : sessionMeta.role;
  }
  if (sessionMeta.delegationPermissions === 'view_only') {
    return 'viewer';
  }
  return user.role === 'admin' ? 'manager' : (user.role || 'viewer');
};

const formatUserResponse = async (user, sessionMeta = null) => {
  let parentUsername = null;
  if (user.managedBy) {
    const parent = await User.findById(user.managedBy).select('username');
    if (parent) parentUsername = parent.username;
  }
  const isDelegatedSession = Boolean(sessionMeta?.isDelegatedSession);
  return {
    id: user._id ? user._id.toString() : user.id,
    username: user.username,
    role: resolveEffectiveRole(user, sessionMeta),
    totpEnabled: !!user.totpEnabled,
    managedBy: user.managedBy ? user.managedBy.toString() : null,
    parentUsername,
    isDelegatedSession,
    delegatedFrom: isDelegatedSession && sessionMeta?.delegatedFrom
      ? sessionMeta.delegatedFrom.toString()
      : null,
    delegationPermissions: isDelegatedSession
      ? (sessionMeta?.delegationPermissions || 'view_only')
      : null,
  };
};

// @route   POST api/auth/login
// @desc    Authenticate user & return access token or require 2FA
// @access  Public
router.post(
  '/login',
  authRateLimiter,
  validate({ body: loginSchema }),
  asyncHandler(async (req, res) => {
    const { username, password } = getValidated(req, 'body');
    const ip = getClientIp(req);
    const userAgent = req.headers['user-agent'] || 'unknown';

    // 1. Check if user exists
    const user = await User.findOne({ username });
    if (!user) {
      logAudit({
        userId: null,
        attemptedUsername: username,
        success: false,
        ip,
        userAgent,
      });
      throw new UnauthorizedError('Invalid credentials');
    }

    // 2. Check if password matches
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      logAudit({
        userId: user._id,
        attemptedUsername: username,
        success: false,
        ip,
        userAgent,
      });
      throw new UnauthorizedError('Invalid credentials');
    }

    // 3. If 2FA enabled, respond with require2FA and temporary 5-min token
    if (user.totpEnabled) {
      const tempToken = generateTemp2FAToken(user._id);
      return res.json({
        success: true,
        require2FA: true,
        tempToken,
      });
    }

    // 4. Issue standard tokens when 2FA is not enabled
    const token = generateAccessToken(user);
    const rawRefreshToken = generateRefreshToken();
    const tokenHash = hashToken(rawRefreshToken);
    const familyId = generateTokenFamilyId();

    await RefreshToken.create({
      userId: user._id,
      tokenHash,
      familyId,
      expiresAt: getRefreshTokenExpiresAt(),
      isDelegatedSession: false,
      delegatedFrom: null,
      delegationPermissions: null,
    });

    res.cookie('refreshToken', rawRefreshToken, getCookieOptions());

    logAudit({
      userId: user._id,
      attemptedUsername: username,
      success: true,
      ip,
      userAgent,
    });

    res.json({
      success: true,
      token,
      user: await formatUserResponse(user),
    });
  })
);

// @route   POST api/auth/login/2fa
// @desc    Verify TOTP or backup code with tempToken, issue final tokens
// @access  Public
router.post(
  '/login/2fa',
  authRateLimiter,
  validate({ body: twoFALoginSchema }),
  asyncHandler(async (req, res) => {
    const { tempToken, code, backupCode } = getValidated(req, 'body');
    const ip = getClientIp(req);
    const userAgent = req.headers['user-agent'] || 'unknown';

    // 1. Verify temp 2FA token with explicit algorithm pinning
    let decoded;
    try {
      decoded = jwt.verify(tempToken, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch {
      throw new UnauthorizedError('Invalid or expired 2FA session. Please log in again.');
    }

    if (!decoded.user || !decoded.user.temp2FA) {
      throw new UnauthorizedError('Invalid 2FA session token');
    }

    const userId = decoded.user.id;
    const user = await User.findById(userId).select('+totpSecret +backupCodes +lastTotpTimestep');
    if (!user || !user.totpEnabled) {
      throw new UnauthorizedError('User not found or 2FA is not enabled');
    }

    // 2. Handle Backup Code Verification (atomic $pull; never mutates lastTotpTimestep)
    if (backupCode) {
      const cleanBackup = backupCode.trim().toUpperCase();
      let matchedHash = null;

      for (const hashedCode of user.backupCodes || []) {
        const isMatch = await bcrypt.compare(cleanBackup, hashedCode);
        if (isMatch) {
          matchedHash = hashedCode;
          break;
        }
      }

      if (!matchedHash) {
        logAudit({
          userId: user._id,
          attemptedUsername: user.username,
          success: false,
          ip,
          userAgent,
        });
        throw new UnauthorizedError('Invalid backup code');
      }

      const consumed = await User.findOneAndUpdate(
        { _id: user._id, backupCodes: matchedHash },
        { $pull: { backupCodes: matchedHash } },
        { new: true }
      );
      if (!consumed) {
        logAudit({
          userId: user._id,
          attemptedUsername: user.username,
          success: false,
          ip,
          userAgent,
        });
        throw new UnauthorizedError('Invalid or already used backup code');
      }
    } else if (code) {
      // 3. Handle TOTP Code Verification with atomic monotonic timestep guard
      const plainSecret = decryptSecret(user.totpSecret);
      const { valid, matchedTimestep } = verifyCodeWithTimestep(plainSecret, code);

      if (!valid) {
        logAudit({
          userId: user._id,
          attemptedUsername: user.username,
          success: false,
          ip,
          userAgent,
        });
        throw new UnauthorizedError('Invalid two-factor authentication code');
      }

      const consumed = await User.findOneAndUpdate(
        {
          _id: user._id,
          $or: [
            { lastTotpTimestep: { $exists: false } },
            { lastTotpTimestep: null },
            { lastTotpTimestep: { $lt: matchedTimestep } },
          ],
        },
        { $set: { lastTotpTimestep: matchedTimestep } },
        { new: true }
      );

      if (!consumed) {
        logAudit({
          userId: user._id,
          attemptedUsername: user.username,
          success: false,
          ip,
          userAgent,
        });
        throw new UnauthorizedError('Two-factor authentication code has already been used. Please wait for the next code.');
      }
    }

    // 4. Verification successful: Issue access token + refresh token with familyId
    const token = generateAccessToken(user);
    const rawRefreshToken = generateRefreshToken();
    const tokenHash = hashToken(rawRefreshToken);
    const familyId = generateTokenFamilyId();

    await RefreshToken.create({
      userId: user._id,
      tokenHash,
      familyId,
      expiresAt: getRefreshTokenExpiresAt(),
      isDelegatedSession: false,
      delegatedFrom: null,
      delegationPermissions: null,
    });

    res.cookie('refreshToken', rawRefreshToken, getCookieOptions());

    logAudit({
      userId: user._id,
      attemptedUsername: user.username,
      success: true,
      ip,
      userAgent,
    });

    res.json({
      success: true,
      token,
      user: await formatUserResponse(user),
    });
  })
);

// @route   POST api/auth/refresh
// @desc    Read refresh token cookie, atomically rotate token within family, issue new access token
// @access  Public (reads HTTP-only cookie; protected by Origin/Referer CSRF check)
router.post(
  '/refresh',
  verifyRefreshOrigin,
  authRateLimiter,
  asyncHandler(async (req, res) => {
    // Strictly cookie-only: ignore any body-supplied refresh tokens
    const rawRefreshToken = req.cookies?.refreshToken;

    if (!rawRefreshToken) {
      throw new UnauthorizedError('No refresh token cookie provided');
    }

    const incomingHash = hashToken(rawRefreshToken);
    const now = new Date();

    // Atomic rotation claim: only one concurrent caller can claim an unrevoked, unexpired token
    const tokenRecord = await RefreshToken.findOneAndUpdate(
      {
        tokenHash: incomingHash,
        revoked: false,
        expiresAt: { $gt: now },
      },
      {
        $set: {
          revoked: true,
          rotatedAt: now,
        },
      },
      { new: false }
    );

    if (tokenRecord) {
      const user = await User.findById(tokenRecord.userId);
      if (!user) {
        res.clearCookie('refreshToken', getClearCookieOptions());
        throw new UnauthorizedError('User no longer exists');
      }

      const familyId = tokenRecord.familyId || generateTokenFamilyId();
      const delegationMeta = tokenRecord.isDelegatedSession && tokenRecord.delegatedFrom
        ? {
            delegatedFrom: tokenRecord.delegatedFrom,
            permissions: tokenRecord.delegationPermissions || 'view_only',
          }
        : null;

      const newAccessToken = generateAccessToken(user, delegationMeta);
      const newRawRefreshToken = generateRefreshToken();
      const rt2Hash = hashToken(newRawRefreshToken);

      try {
        await RefreshToken.create({
          userId: user._id,
          tokenHash: rt2Hash,
          familyId,
          expiresAt: getRefreshTokenExpiresAt(),
          isDelegatedSession: Boolean(delegationMeta),
          delegatedFrom: delegationMeta ? delegationMeta.delegatedFrom : null,
          delegationPermissions: delegationMeta ? delegationMeta.permissions : null,
        });
      } catch (createErr) {
        // Restore RT1 so transient DB write failures do not brick the active session
        await RefreshToken.updateOne(
          { _id: tokenRecord._id },
          { $set: { revoked: false, rotatedAt: null } }
        );
        throw createErr;
      }

      await RefreshToken.updateOne(
        { _id: tokenRecord._id },
        { $set: { familyId, replacedByTokenHash: rt2Hash } }
      );

      res.cookie('refreshToken', newRawRefreshToken, getCookieOptions());

      return res.json({
        success: true,
        token: newAccessToken,
        user: await formatUserResponse(user, {
          isDelegatedSession: Boolean(delegationMeta),
          delegatedFrom: delegationMeta?.delegatedFrom || null,
          delegationPermissions: delegationMeta?.permissions || null,
        }),
      });
    }

    // Not matched by atomic unrevoked claim: inspect existing record
    const existingRecord = await RefreshToken.findOne({ tokenHash: incomingHash });
    if (!existingRecord || existingRecord.expiresAt <= now) {
      res.clearCookie('refreshToken', getClearCookieOptions());
      throw new UnauthorizedError('Invalid or expired refresh token');
    }

    // 10-second read-only multi-tab grace window:
    // Only valid when revoked by normal rotation (rotatedAt is set and within 10s).
    // Post-logout or compromise revocations set rotatedAt: null (0s grace).
    const isWithinGraceWindow =
      existingRecord.revoked &&
      existingRecord.rotatedAt &&
      Date.now() - existingRecord.rotatedAt.getTime() < REFRESH_GRACE_WINDOW_MS;

    if (isWithinGraceWindow) {
      const user = await User.findById(existingRecord.userId);
      if (!user) {
        res.clearCookie('refreshToken', getClearCookieOptions());
        throw new UnauthorizedError('User no longer exists');
      }

      const delegationMeta = existingRecord.isDelegatedSession && existingRecord.delegatedFrom
        ? {
            delegatedFrom: existingRecord.delegatedFrom,
            permissions: existingRecord.delegationPermissions || 'view_only',
          }
        : null;

      const newAccessToken = generateAccessToken(user, delegationMeta);

      // Explicitly omit Set-Cookie (neither set nor clear) so Tab A's rotated RT2 cookie is preserved
      return res.json({
        success: true,
        token: newAccessToken,
        user: await formatUserResponse(user, {
          isDelegatedSession: Boolean(delegationMeta),
          delegatedFrom: delegationMeta?.delegatedFrom || null,
          delegationPermissions: delegationMeta?.permissions || null,
        }),
      });
    }

    // Outside grace window or post-logout replay: revoke entire token family (0s grace)
    const familyFilter = existingRecord.familyId
      ? { userId: existingRecord.userId, familyId: existingRecord.familyId }
      : { userId: existingRecord.userId, _id: existingRecord._id };

    await RefreshToken.updateMany(familyFilter, {
      $set: { revoked: true, rotatedAt: null },
    });

    res.clearCookie('refreshToken', getClearCookieOptions());
    throw new UnauthorizedError('Security alert: Revoked refresh token reused. Session terminated.');
  })
);

// @route   POST api/auth/logout
// @desc    Revoke refresh token family & clear cookie (idempotent, tolerates expired access JWT)
// @access  Public / Optional Auth (protected by Origin/Referer CSRF check)
router.post(
  '/logout',
  verifyRefreshOrigin,
  asyncHandler(async (req, res) => {
    // Clear cookie unconditionally before any DB work so client state is cleared even on DB blips
    res.clearCookie('refreshToken', getClearCookieOptions());

    const optionalUser = extractOptionalUser(req);
    req.user = optionalUser;

    const rawRefreshToken = req.cookies?.refreshToken;
    if (rawRefreshToken) {
      const incomingHash = hashToken(rawRefreshToken);
      const tokenRecord = await RefreshToken.findOne({ tokenHash: incomingHash });

      if (tokenRecord) {
        const familyFilter = tokenRecord.familyId
          ? { userId: tokenRecord.userId, familyId: tokenRecord.familyId }
          : { userId: tokenRecord.userId, _id: tokenRecord._id };

        await RefreshToken.updateMany(familyFilter, {
          $set: { revoked: true, rotatedAt: null },
        });
      }
    }

    res.json({ success: true, message: 'Logged out successfully' });
  })
);

// @route   GET api/auth/me
// @desc    Get current user profile & security status
// @access  Private (auth)
router.get(
  '/me',
  auth,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user.id);
    if (!user) {
      throw new NotFoundError('User not found');
    }

    res.json({
      success: true,
      user: await formatUserResponse(user, {
        isDelegatedSession: Boolean(req.user?.isDelegatedSession),
        role: req.user?.role,
        delegatedFrom: req.user?.delegatedFrom || null,
        delegationPermissions: req.user?.delegationPermissions || null,
      }),
    });
  })
);

// @route   POST api/auth/2fa/setup
// @desc    Generate a new TOTP secret (base32) and persist encrypted pending secret server-side
// @access  Private (auth, non-delegated)
router.post(
  '/2fa/setup',
  auth,
  blockDelegatedSession,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user.id);
    if (!user) {
      throw new NotFoundError('User not found');
    }

    if (user.totpEnabled) {
      throw new BadRequestError('Two-factor authentication is already enabled on this account');
    }

    const { secret, otpauth_url } = generateSecret();
    const formattedSecret = secret.match(/.{1,4}/g)?.join(' ') || secret;
    const encryptedPendingSecret = encryptSecret(secret);
    const pendingExpiresAt = new Date(Date.now() + PENDING_2FA_TTL_MS);

    await User.updateOne(
      { _id: user._id },
      {
        $set: {
          pendingTotpSecret: encryptedPendingSecret,
          pendingTotpExpiresAt: pendingExpiresAt,
        },
      }
    );

    res.json({
      success: true,
      secret,
      formattedSecret,
      otpauth_url,
    });
  })
);

// @route   POST api/auth/2fa/verify-setup
// @desc    Re-authenticate with password, verify TOTP against server-side pending secret, enable 2FA
// @access  Private (auth, non-delegated)
router.post(
  '/2fa/verify-setup',
  auth,
  blockDelegatedSession,
  authRateLimiter,
  validate({ body: verifySetupSchema }),
  asyncHandler(async (req, res) => {
    // Strictly ignore any client-supplied secret; always read pendingTotpSecret from MongoDB
    const { password, code } = getValidated(req, 'body');

    const user = await User.findById(req.user.id).select(
      '+password +pendingTotpSecret +pendingTotpExpiresAt +lastTotpTimestep'
    );
    if (!user || !user.password) {
      throw new UnauthorizedError('Authentication required');
    }

    // 1. Verify current password FIRST (before TOTP check)
    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      throw new UnauthorizedError('Invalid password');
    }

    if (user.totpEnabled) {
      throw new BadRequestError('Two-factor authentication is already enabled on this account');
    }

    const now = new Date();
    if (!user.pendingTotpSecret || !user.pendingTotpExpiresAt || user.pendingTotpExpiresAt <= now) {
      throw new BadRequestError('Invalid or expired 2FA setup session. Please re-enable 2FA.');
    }

    // 2. Decrypt server-side pending secret with explicit null guard
    const plainSecret = decryptSecret(user.pendingTotpSecret);
    if (!plainSecret) {
      throw new BadRequestError('Invalid or expired 2FA setup session. Please re-enable 2FA.');
    }

    // 3. Verify TOTP code & extract timestep
    const { valid, matchedTimestep } = verifyCodeWithTimestep(plainSecret, code);
    if (!valid) {
      throw new BadRequestError('Invalid verification code. Please check your authenticator app and try again.');
    }

    const { plain: plainBackupCodes, hashed: hashedBackupCodes } = await generateBackupCodes(10);

    // 4. Single atomic activation + replay-protection update
    const updatedUser = await User.findOneAndUpdate(
      {
        _id: user._id,
        totpEnabled: { $ne: true },
        pendingTotpSecret: user.pendingTotpSecret,
        pendingTotpExpiresAt: { $gt: now },
        $or: [
          { lastTotpTimestep: { $exists: false } },
          { lastTotpTimestep: null },
          { lastTotpTimestep: { $lt: matchedTimestep } },
        ],
      },
      {
        $set: {
          totpEnabled: true,
          totpSecret: user.pendingTotpSecret,
          backupCodes: hashedBackupCodes,
          lastTotpTimestep: matchedTimestep,
        },
        $unset: {
          pendingTotpSecret: 1,
          pendingTotpExpiresAt: 1,
        },
      },
      { new: true }
    );

    if (!updatedUser) {
      const latest = await User.findById(user._id).select(
        '+pendingTotpSecret +pendingTotpExpiresAt +lastTotpTimestep'
      );
      if (latest?.totpEnabled) {
        throw new BadRequestError('Two-factor authentication is already enabled on this account');
      }
      if (!latest?.pendingTotpSecret || !latest?.pendingTotpExpiresAt || latest.pendingTotpExpiresAt <= new Date()) {
        throw new BadRequestError('Invalid or expired 2FA setup session. Please re-enable 2FA.');
      }
      throw new UnauthorizedError('Two-factor authentication code has already been used. Please wait for the next code.');
    }

    res.json({
      success: true,
      message: 'Two-factor authentication has been enabled successfully',
      backupCodes: plainBackupCodes,
    });
  })
);

// @route   POST api/auth/2fa/disable
// @desc    Disable 2FA with password or TOTP re-authentication
// @access  Private (auth, non-delegated)
router.post(
  '/2fa/disable',
  auth,
  blockDelegatedSession,
  authRateLimiter,
  validate({ body: disable2FASchema }),
  asyncHandler(async (req, res) => {
    const { password, code } = getValidated(req, 'body');

    const user = await User.findById(req.user.id).select('+password +totpSecret +lastTotpTimestep');
    if (!user) {
      throw new NotFoundError('User not found');
    }

    if (!user.totpEnabled) {
      throw new BadRequestError('2FA is already disabled');
    }

    if (password) {
      if (!user.password) {
        throw new UnauthorizedError('Invalid password');
      }
      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) {
        throw new UnauthorizedError('Invalid password');
      }

      await User.updateOne(
        { _id: user._id },
        {
          $set: { totpEnabled: false, backupCodes: [] },
          $unset: {
            totpSecret: 1,
            pendingTotpSecret: 1,
            pendingTotpExpiresAt: 1,
            lastTotpTimestep: 1,
          },
        }
      );
    } else if (code) {
      const plainSecret = decryptSecret(user.totpSecret);
      const { valid, matchedTimestep } = verifyCodeWithTimestep(plainSecret, code);
      if (!valid) {
        throw new UnauthorizedError('Invalid two-factor authentication code');
      }

      const disabled = await User.findOneAndUpdate(
        {
          _id: user._id,
          totpEnabled: true,
          $or: [
            { lastTotpTimestep: { $exists: false } },
            { lastTotpTimestep: null },
            { lastTotpTimestep: { $lt: matchedTimestep } },
          ],
        },
        {
          $set: { totpEnabled: false, backupCodes: [] },
          $unset: {
            totpSecret: 1,
            pendingTotpSecret: 1,
            pendingTotpExpiresAt: 1,
            lastTotpTimestep: 1,
          },
        },
        { new: true }
      );

      if (!disabled) {
        throw new UnauthorizedError('Two-factor authentication code has already been used. Please wait for the next code.');
      }
    }

    res.json({
      success: true,
      message: 'Two-factor authentication disabled successfully',
    });
  })
);

// @route   GET api/auth/audit-logs
// @desc    Get paginated login audit logs for current user
// @access  Private (auth, non-delegated)
router.get(
  '/audit-logs',
  auth,
  blockDelegatedSession,
  asyncHandler(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const skip = (page - 1) * limit;

    const query = { userId: req.user.id };

    const [total, logs] = await Promise.all([
      LoginAudit.countDocuments(query),
      LoginAudit.find(query).sort({ timestamp: -1 }).skip(skip).limit(limit),
    ]);

    res.json({
      success: true,
      total,
      page,
      pages: Math.ceil(total / limit),
      logs,
    });
  })
);

module.exports = router;
