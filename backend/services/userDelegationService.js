// backend/services/userDelegationService.js
const User = require('../models/User');
const AccountDelegation = require('../models/AccountDelegation');
const { NotFoundError, ConflictError, ForbiddenError, BadRequestError } = require('../utils/errors');
const { logAudit } = require('../utils/auditLogger');
const { generateAccessToken } = require('../utils/tokenUtils');
const portfolioService = require('../utils/portfolioService');
const netWorthService = require('./netWorthService');

/**
 * Returns all accounts switchable by the current authenticated session
 * (self, managed dependents, active delegations).
 */
async function getSwitchableAccounts(reqUser) {
  const primaryUserId = reqUser.delegatedFrom || reqUser.id;
  const primaryUser = await User.findById(primaryUserId).select('-password -totpSecret -backupCodes');
  if (!primaryUser) {
    throw new NotFoundError('Primary user not found');
  }

  const accounts = [];

  // 1. Primary Self Account
  accounts.push({
    id: primaryUser._id.toString(),
    username: primaryUser.username,
    fullName: primaryUser.fullName || primaryUser.username,
    role: primaryUser.role,
    isSelf: true,
    isCurrent: reqUser.id === primaryUser._id.toString(),
    relationship: 'self',
    permissions: 'full_access',
  });

  // When already in a delegated session, restrict switchable accounts strictly to the primary owner
  if (reqUser.isDelegatedSession === true) {
    return {
      success: true,
      accounts,
      isDelegatedSession: true,
      primaryUserId,
    };
  }

  // 2. Managed Dependents (users where managedBy === primaryUserId)
  const managedUsers = await User.find({ managedBy: primaryUserId }).select(
    '_id username fullName role managedBy'
  );
  for (const m of managedUsers) {
    accounts.push({
      id: m._id.toString(),
      username: m.username,
      fullName: m.fullName || m.username,
      role: m.role,
      isManaged: true,
      relationship: 'dependent',
      permissions: 'full_access',
      isCurrent: reqUser.id === m._id.toString(),
    });
  }

  // 3. Active Delegations where primary user is the delegate
  const delegations = await AccountDelegation.find({
    delegate: primaryUserId,
    status: 'active',
  }).populate('delegator', '_id username fullName role');

  for (const d of delegations) {
    if (d.delegator) {
      accounts.push({
        id: d.delegator._id.toString(),
        username: d.delegator.username,
        fullName: d.delegator.fullName || d.delegator.username,
        role: d.permissions === 'view_only' ? 'viewer' : d.delegator.role,
        isDelegated: true,
        relationship: d.relationship || 'other',
        permissions: d.permissions || 'view_only',
        delegationId: d._id.toString(),
        isCurrent: reqUser.id === d.delegator._id.toString(),
      });
    }
  }

  return {
    success: true,
    accounts,
    isDelegatedSession: Boolean(reqUser.isDelegatedSession || reqUser.delegatedFrom),
    primaryUserId,
  };
}

/**
 * Switches active session to primary account, managed dependent, or active delegated account.
 */
async function switchAccount({ reqUser, targetUserId }) {
  const primaryUserId = reqUser.delegatedFrom || reqUser.id;

  // Guard against delegation hopping/chaining: delegated sessions may only return to the primary account
  if (reqUser.isDelegatedSession === true) {
    if (!targetUserId || String(targetUserId) !== String(reqUser.delegatedFrom)) {
      throw new ForbiddenError('Delegated sessions may only return to the primary account');
    }
  }

  // A. Switching back to primary account
  if (targetUserId === primaryUserId.toString()) {
    const primaryUser = await User.findById(primaryUserId).select('-password -totpSecret -backupCodes');
    if (!primaryUser) throw new NotFoundError('Primary account not found');

    const token = generateAccessToken(primaryUser);
    return {
      success: true,
      message: `Switched back to primary account @${primaryUser.username}`,
      token,
      user: {
        id: primaryUser._id.toString(),
        username: primaryUser.username,
        role: primaryUser.role,
        fullName: primaryUser.fullName,
        isDelegatedSession: false,
        delegatedFrom: null,
        delegationPermissions: null,
      },
    };
  }

  // B. Switching to managed dependent
  const managedUser = await User.findOne({ _id: targetUserId, managedBy: primaryUserId }).select(
    '-password -totpSecret -backupCodes'
  );
  if (managedUser) {
    const clampedRole = managedUser.role === 'admin' ? 'manager' : (managedUser.role || 'viewer');
    const token = generateAccessToken(managedUser, {
      delegatedFrom: primaryUserId,
      permissions: 'full_access',
    });
    return {
      success: true,
      message: `Switched to managed account @${managedUser.username}`,
      token,
      user: {
        id: managedUser._id.toString(),
        username: managedUser.username,
        role: clampedRole,
        fullName: managedUser.fullName,
        isDelegatedSession: true,
        delegatedFrom: primaryUserId.toString(),
        delegationPermissions: 'full_access',
      },
    };
  }

  // C. Switching to active delegated account
  const delegation = await AccountDelegation.findOne({
    delegator: targetUserId,
    delegate: primaryUserId,
    status: 'active',
  });

  if (delegation) {
    const targetUser = await User.findById(targetUserId).select('-password -totpSecret -backupCodes');
    if (!targetUser) throw new NotFoundError('Delegated user account not found');

    const effectiveRole =
      delegation.permissions === 'view_only'
        ? 'viewer'
        : (targetUser.role === 'admin' ? 'manager' : (targetUser.role || 'viewer'));
    const token = generateAccessToken(targetUser, {
      delegatedFrom: primaryUserId,
      permissions: delegation.permissions,
    });

    return {
      success: true,
      message: `Switched to delegated account @${targetUser.username}`,
      token,
      user: {
        id: targetUser._id.toString(),
        username: targetUser.username,
        role: effectiveRole,
        fullName: targetUser.fullName,
        isDelegatedSession: true,
        delegatedFrom: primaryUserId.toString(),
        delegationPermissions: delegation.permissions,
      },
    };
  }

  // D. Unauthorized switch attempt
  throw new ForbiddenError('You do not have delegation access to switch to this account');
}

/**
 * Grants a new account delegation from reqUser to targetUsername.
 */
async function createDelegation({ reqUser, payload, reqMeta = {} }) {
  const { targetUsername, relationship, permissions, notes } = payload;

  const delegateUser = await User.findOne({ username: targetUsername });
  if (!delegateUser) {
    throw new NotFoundError(`User @${targetUsername} not found`);
  }

  if (delegateUser._id.toString() === reqUser.id.toString()) {
    throw new BadRequestError('Self-delegation is not allowed');
  }

  const existing = await AccountDelegation.findOne({
    delegator: reqUser.id,
    delegate: delegateUser._id,
  });
  if (existing) {
    throw new ConflictError('Delegation already exists for this user');
  }

  const delegation = await AccountDelegation.create({
    delegator: reqUser.id,
    delegate: delegateUser._id,
    relationship: relationship || 'dependent',
    permissions: permissions || 'view_only',
    notes,
    status: 'active',
  });

  logAudit({
    userId: reqUser.id,
    targetUserId: delegateUser._id,
    action: 'create_delegation',
    success: true,
    ip: reqMeta.ip || 'unknown',
    userAgent: reqMeta.userAgent || 'unknown',
  });

  return {
    success: true,
    message: `Delegation granted to @${delegateUser.username}`,
    delegation,
  };
}

/**
 * Revokes an existing delegation owned by or granted to reqUser.
 */
async function revokeDelegation({ reqUser, delegationId, reqMeta = {} }) {
  const delegation = await AccountDelegation.findOne({
    _id: delegationId,
    $or: [{ delegator: reqUser.id }, { delegate: reqUser.id }],
  });

  if (!delegation) {
    throw new NotFoundError('Delegation record not found');
  }

  delegation.status = 'revoked';
  await delegation.save();

  logAudit({
    userId: reqUser.id,
    targetUserId: delegation.delegate,
    action: 'revoke_delegation',
    success: true,
    ip: reqMeta.ip || 'unknown',
    userAgent: reqMeta.userAgent || 'unknown',
  });

  return {
    success: true,
    message: 'Delegation successfully revoked',
    delegation,
  };
}

/**
 * Computes consolidated family office net worth, assets, and liabilities rollup
 * across self, managed dependents, and active delegations in parallel.
 */
async function getFamilyRollup(reqUser) {
  const primaryUserId = reqUser.delegatedFrom || reqUser.id;
  const primaryUser = await User.findById(primaryUserId).select('-password -totpSecret -backupCodes');
  if (!primaryUser) {
    throw new NotFoundError('Primary user account not found');
  }

  const membersList = [
    {
      user: primaryUser,
      relationship: 'self',
      isSelf: true,
      permissions: 'full_access',
    },
  ];

  const managedUsers = await User.find({ managedBy: primaryUserId }).select(
    '-password -totpSecret -backupCodes'
  );
  for (const m of managedUsers) {
    membersList.push({
      user: m,
      relationship: 'dependent',
      isSelf: false,
      isManaged: true,
      permissions: 'full_access',
    });
  }

  const delegations = await AccountDelegation.find({
    delegate: primaryUserId,
    status: 'active',
  }).populate('delegator', '-password -totpSecret -backupCodes');

  for (const d of delegations) {
    if (d.delegator) {
      membersList.push({
        user: d.delegator,
        relationship: d.relationship || 'other',
        isSelf: false,
        isDelegated: true,
        permissions: d.permissions,
      });
    }
  }

  const memberSummaries = await Promise.all(
    membersList.map(async (item) => {
      const u = item.user;
      const memberId = u._id.toString();
      let totalAssets = 0;
      let totalDebts = 0;
      let netWorth = 0;
      let holdingsCount = 0;

      try {
        const [summary, canonical] = await Promise.all([
          portfolioService.getPortfolioSummary(memberId),
          netWorthService.computeCanonicalNetWorth(memberId),
        ]);
        holdingsCount = Number(summary.holdingsCount || 0);
        totalAssets = Number(canonical.totalAssets || 0);
        totalDebts = Number(canonical.totalLiabilities || 0);
        netWorth = Number(canonical.netWorth || 0);
      } catch {
        totalAssets = 0;
        totalDebts = 0;
        netWorth = 0;
      }

      return {
        userId: memberId,
        username: u.username,
        fullName: u.fullName || u.username,
        role: u.role,
        relationship: item.relationship,
        permissions: item.permissions,
        isSelf: !!item.isSelf,
        isManaged: !!item.isManaged,
        isDelegated: !!item.isDelegated,
        totalAssets,
        totalDebts,
        netWorth,
        holdingsCount,
      };
    })
  );

  const consolidatedAssets = Number(
    memberSummaries.reduce((sum, m) => sum + m.totalAssets, 0).toFixed(2)
  );
  const consolidatedDebts = Number(
    memberSummaries.reduce((sum, m) => sum + m.totalDebts, 0).toFixed(2)
  );
  const consolidatedNetWorth = Number(
    memberSummaries.reduce((sum, m) => sum + m.netWorth, 0).toFixed(2)
  );

  return {
    success: true,
    consolidatedNetWorth,
    consolidatedAssets,
    consolidatedDebts,
    rollupCount: memberSummaries.length,
    members: memberSummaries,
  };
}

module.exports = {
  getSwitchableAccounts,
  switchAccount,
  createDelegation,
  revokeDelegation,
  getFamilyRollup,
};
