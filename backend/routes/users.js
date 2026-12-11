// backend/routes/users.js
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const auth = require('../middleware/auth');
const authorize = require('../middleware/authorize');
const { blockDelegatedSession } = authorize;
const validate = require('../middleware/validate');
const asyncHandler = require('../utils/asyncHandler');
const { NotFoundError, ConflictError } = require('../utils/errors');
const { getValidated, getClientIp } = require('../utils/requestHelpers');
const { logAudit } = require('../utils/auditLogger');
const {
  updateProfileSchema,
  userParamsSchema,
  switchAccountSchema,
  createDelegationSchema,
  delegationParamsSchema,
} = require('../validationSchemas/userSchemas');
const { invalidatePortfolioCache } = require('../utils/portfolioService');
const userDelegationService = require('../services/userDelegationService');

const sanitizeUserProfile = (user) => {
  const obj = user.toObject ? user.toObject() : { ...user };
  delete obj.password;
  delete obj.totpSecret;
  delete obj.backupCodes;
  return obj;
};

const ALLOWED_PROFILE_FIELDS = [
  'fullName',
  'dateOfBirth',
  'nationalId',
  'phone',
  'address',
  'title',
  'company',
  'department',
  'employeeId',
  'email',
  'username',
  'costBasisMethod',
];

const filterAllowedProfileFields = (data) => {
  const safe = {};
  for (const key of ALLOWED_PROFILE_FIELDS) {
    if (data[key] !== undefined) {
      safe[key] = data[key];
    }
  }
  return safe;
};

// @route   GET /api/users/profile
// @desc    Get current user's full profile
// @access  Private
router.get('/profile', auth, asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id).select('-password -totpSecret -backupCodes');
  if (!user) {
    throw new NotFoundError('User profile not found');
  }
  res.json({
    success: true,
    user: sanitizeUserProfile(user),
  });
}));

// @route   PUT /api/users/profile
// @desc    Update current user's profile
// @access  Private
router.put(
  '/profile',
  auth,
  blockDelegatedSession,
  validate({ body: updateProfileSchema }),
  asyncHandler(async (req, res) => {
    const updateData = getValidated(req, 'body');

    // Check unique constraints for username, email, nationalId, employeeId if changed
    if (updateData.username) {
      const existing = await User.findOne({ username: updateData.username, _id: { $ne: req.user.id } });
      if (existing) throw new ConflictError('Username is already taken');
    }
    if (updateData.email) {
      const existing = await User.findOne({ email: updateData.email, _id: { $ne: req.user.id } });
      if (existing) throw new ConflictError('Email is already in use');
    }
    if (updateData.nationalId) {
      const existing = await User.findOne({ nationalId: updateData.nationalId, _id: { $ne: req.user.id } });
      if (existing) throw new ConflictError('National ID is already registered to another user');
    }
    if (updateData.employeeId) {
      const existing = await User.findOne({ employeeId: updateData.employeeId, _id: { $ne: req.user.id } });
      if (existing) throw new ConflictError('Employee ID is already registered to another user');
    }

    const safeUpdateData = filterAllowedProfileFields(updateData);

    const updatedUser = await User.findByIdAndUpdate(
      req.user.id,
      { $set: safeUpdateData },
      { new: true, runValidators: true }
    ).select('-password -totpSecret -backupCodes');

    invalidatePortfolioCache(req.user.id);

    logAudit({
      userId: req.user.id,
      targetUserId: req.user.id,
      action: 'update_profile',
      success: true,
      ip: getClientIp(req),
      userAgent: req.headers['user-agent'] || 'unknown',
    });

    res.json({
      success: true,
      message: 'Profile updated successfully',
      user: sanitizeUserProfile(updatedUser),
    });
  })
);

// @route   GET /api/users/:id/profile
// @desc    Admin view of another user's profile
// @access  Private (Admin only)
router.get(
  '/:id/profile',
  auth,
  authorize(['admin']),
  validate({ params: userParamsSchema }),
  asyncHandler(async (req, res) => {
    const { id } = getValidated(req, 'params');
    const user = await User.findById(id).select('-password -totpSecret -backupCodes');
    if (!user) {
      throw new NotFoundError('User not found');
    }
    res.json({
      success: true,
      user: sanitizeUserProfile(user),
    });
  })
);

// @route   PUT /api/users/:id/profile
// @desc    Admin update of another user's profile
// @access  Private (Admin only)
router.put(
  '/:id/profile',
  auth,
  authorize(['admin']),
  validate({ params: userParamsSchema, body: updateProfileSchema }),
  asyncHandler(async (req, res) => {
    const { id } = getValidated(req, 'params');
    const updateData = getValidated(req, 'body');

    const userToUpdate = await User.findById(id);
    if (!userToUpdate) {
      throw new NotFoundError('User not found');
    }

    if (updateData.username) {
      const existing = await User.findOne({ username: updateData.username, _id: { $ne: id } });
      if (existing) throw new ConflictError('Username is already taken');
    }
    if (updateData.email) {
      const existing = await User.findOne({ email: updateData.email, _id: { $ne: id } });
      if (existing) throw new ConflictError('Email is already in use');
    }
    if (updateData.nationalId) {
      const existing = await User.findOne({ nationalId: updateData.nationalId, _id: { $ne: id } });
      if (existing) throw new ConflictError('National ID is already registered');
    }
    if (updateData.employeeId) {
      const existing = await User.findOne({ employeeId: updateData.employeeId, _id: { $ne: id } });
      if (existing) throw new ConflictError('Employee ID is already registered');
    }

    const safeUpdateData = filterAllowedProfileFields(updateData);

    const updatedUser = await User.findByIdAndUpdate(
      id,
      { $set: safeUpdateData },
      { new: true, runValidators: true }
    ).select('-password -totpSecret -backupCodes');

    invalidatePortfolioCache(id);

    logAudit({
      userId: req.user.id,
      targetUserId: id,
      action: 'admin_update_profile',
      success: true,
      ip: getClientIp(req),
      userAgent: req.headers['user-agent'] || 'unknown',
    });

    res.json({
      success: true,
      message: 'User profile updated successfully by admin',
      user: sanitizeUserProfile(updatedUser),
    });
  })
);

// @route   GET /api/users/switchable-accounts
// @desc    Get all switchable accounts (self, managed dependents, active delegations)
// @access  Private
router.get(
  '/switchable-accounts',
  auth,
  asyncHandler(async (req, res) => {
    const result = await userDelegationService.getSwitchableAccounts(req.user);
    res.json(result);
  })
);

// @route   POST /api/users/switch-account
// @desc    Switch active session to managed dependent or delegated account
// @access  Private
router.post(
  '/switch-account',
  auth,
  validate({ body: switchAccountSchema }),
  asyncHandler(async (req, res) => {
    const { targetUserId } = getValidated(req, 'body');
    const result = await userDelegationService.switchAccount({
      reqUser: req.user,
      targetUserId,
    });
    res.json(result);
  })
);

// @route   POST /api/users/delegations
// @desc    Create new account delegation
// @access  Private
router.post(
  '/delegations',
  auth,
  blockDelegatedSession,
  validate({ body: createDelegationSchema }),
  asyncHandler(async (req, res) => {
    const payload = getValidated(req, 'body');
    const result = await userDelegationService.createDelegation({
      reqUser: req.user,
      payload,
      reqMeta: {
        ip: getClientIp(req),
        userAgent: req.headers['user-agent'] || 'unknown',
      },
    });
    res.status(201).json(result);
  })
);

// @route   PUT /api/users/delegations/:id/revoke
// @desc    Revoke an active delegation
// @access  Private
router.put(
  '/delegations/:id/revoke',
  auth,
  blockDelegatedSession,
  validate({ params: delegationParamsSchema }),
  asyncHandler(async (req, res) => {
    const { id } = getValidated(req, 'params');
    const result = await userDelegationService.revokeDelegation({
      reqUser: req.user,
      delegationId: id,
      reqMeta: {
        ip: getClientIp(req),
        userAgent: req.headers['user-agent'] || 'unknown',
      },
    });
    res.json(result);
  })
);

// @route   GET /api/users/family-rollup
// @desc    Consolidated family office net worth, assets, and liabilities rollup
// @access  Private
router.get(
  '/family-rollup',
  auth,
  asyncHandler(async (req, res) => {
    const result = await userDelegationService.getFamilyRollup(req.user);
    res.json(result);
  })
);

module.exports = router;
