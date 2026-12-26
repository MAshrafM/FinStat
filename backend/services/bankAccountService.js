// backend/services/bankAccountService.js
const BankAccount = require('../models/BankAccount');
const Expenditure = require('../models/Expenditure');
const User = require('../models/User');
const { toPiastres, fromPiastres } = require('../utils/currencyUtils');
const {
  executeInTransaction,
  resolveLiquidBalanceInPiastres,
} = require('../utils/ledgerHelpers');
const { BadRequestError, ForbiddenError, NotFoundError } = require('../utils/errors');
const { assertUniqueLast4ForUser } = require('../utils/last4Guard');
const { logger } = require('../utils/logger');

const ACCOUNT_TYPE_TO_BUCKET = Object.freeze({
  Bank: 'bank',
  Cash: 'cash',
  Prepaid: 'prepaid',
  EWallet: 'prepaid',
});

const DEFAULT_ACCOUNTS_BLUEPRINT = Object.freeze([
  { name: 'Primary Bank', accountType: 'Bank', legacyBucket: 'bank' },
  { name: 'Cash Wallet', accountType: 'Cash', legacyBucket: 'cash' },
  { name: 'Prepaid Card', accountType: 'Prepaid', legacyBucket: 'prepaid' },
]);

const FLAG_CACHE_TTL_MS = 15000;
const featureFlagCache = new Map();

/**
 * Maps an accountType ('Bank'|'Cash'|'Prepaid'|'EWallet') to its canonical legacyBucket.
 * @param {string} accountType
 * @returns {'bank'|'cash'|'prepaid'}
 */
const mapAccountTypeToLegacyBucket = (accountType) => {
  const bucket = ACCOUNT_TYPE_TO_BUCKET[accountType];
  if (!bucket) {
    throw new BadRequestError(`Unsupported accountType: ${accountType}`);
  }
  return bucket;
};

/**
 * Invalidates the in-memory tenant feature-flag cache for a specific user or all users.
 * @param {string|ObjectId} [userId]
 */
const invalidateFeatureFlagCache = (userId) => {
  if (userId) {
    featureFlagCache.delete(String(userId));
  } else {
    featureFlagCache.clear();
  }
};

/**
 * Reads tenant-scoped `User.featureFlags.multiBankLiquidBalanceEnabled` with a bounded <=15s cache TTL.
 * @param {string|ObjectId} userId
 * @returns {Promise<boolean>}
 */
const isMultiBankEnabled = async (userId) => {
  const key = String(userId);
  const now = Date.now();
  const cached = featureFlagCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const user = await User.findById(userId)
    .select('featureFlags.multiBankLiquidBalanceEnabled')
    .lean();
  const enabled = Boolean(user?.featureFlags?.multiBankLiquidBalanceEnabled);
  featureFlagCache.set(key, { value: enabled, expiresAt: now + FLAG_CACHE_TTL_MS });
  return enabled;
};

/**
 * Updates tenant-scoped `multiBankLiquidBalanceEnabled` flag, immediately invalidates cache,
 * and emits a structured pino audit log with zero raw balances/PII.
 */
const setMultiBankEnabled = async ({ targetUserId, enabled, actorUserId, requestId = null }) => {
  const updatedUser = await User.findByIdAndUpdate(
    targetUserId,
    { $set: { 'featureFlags.multiBankLiquidBalanceEnabled': Boolean(enabled) } },
    { new: true }
  )
    .select('_id username role featureFlags')
    .lean();

  if (!updatedUser) {
    throw new NotFoundError('Target user not found');
  }

  invalidateFeatureFlagCache(targetUserId);

  logger.info(
    {
      module: 'bankAccountService',
      action: 'featureFlagToggle',
      flag: 'multiBankLiquidBalanceEnabled',
      targetUserId: String(targetUserId),
      actorUserId: String(actorUserId),
      enabled: Boolean(enabled),
      requestId,
    },
    'Tenant feature flag updated'
  );

  return {
    userId: updatedUser._id,
    featureFlags: {
      multiBankLiquidBalanceEnabled: Boolean(
        updatedUser.featureFlags?.multiBankLiquidBalanceEnabled
      ),
    },
  };
};

/**
 * Ensures a user has default BankAccount records for all 3 legacy buckets.
 * When the user has 0 active accounts, lazily seeds the 3 defaults initialized from
 * either explicit `initialBalancesInPiastres` or the latest non-deleted Expenditure row.
 *
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {mongoose.ClientSession|null} [params.session=null]
 * @param {{ bank?: number, cash?: number, prepaid?: number }|null} [params.initialBalancesInPiastres=null]
 * @returns {Promise<Array>}
 */
const ensureDefaultAccounts = async ({
  userId,
  session = null,
  initialBalancesInPiastres = null,
}) => {
  const existingQuery = BankAccount.find({ user: userId, deletedAt: null }).sort({ createdAt: 1, _id: 1 });
  if (session) existingQuery.session(session);
  const existing = await existingQuery.exec();

  if (existing.length > 0) {
    const existingBuckets = new Set(existing.map((acc) => acc.legacyBucket));
    const missingBlueprints = DEFAULT_ACCOUNTS_BLUEPRINT.filter(
      (bp) => !existingBuckets.has(bp.legacyBucket)
    );
    if (missingBlueprints.length === 0) {
      return existing;
    }

    let seedBalances = initialBalancesInPiastres;
    if (!seedBalances) {
      const latestQuery = Expenditure.findOne({ user: userId, deletedAt: null })
        .sort({ date: -1, _id: -1 })
        .lean();
      if (session) latestQuery.session(session);
      const latestDoc = await latestQuery.exec();
      seedBalances = {
        bank: resolveLiquidBalanceInPiastres(latestDoc, 'bank'),
        cash: resolveLiquidBalanceInPiastres(latestDoc, 'cash'),
        prepaid: resolveLiquidBalanceInPiastres(latestDoc, 'prepaid'),
      };
    }

    const toCreate = missingBlueprints.map((bp) => {
      const piastres = Math.round(Number(seedBalances[bp.legacyBucket]) || 0);
      return {
        user: userId,
        name: bp.name,
        accountType: bp.accountType,
        legacyBucket: bp.legacyBucket,
        currentBalanceInPiastres: piastres,
        currentBalance: fromPiastres(piastres),
        isDefault: true,
        isArchived: false,
      };
    });

    const created = await BankAccount.insertMany(toCreate, session ? { session } : undefined);
    return [...existing, ...created];
  }

  let seedBalances = initialBalancesInPiastres;
  if (!seedBalances) {
    const latestQuery = Expenditure.findOne({ user: userId, deletedAt: null })
      .sort({ date: -1, _id: -1 })
      .lean();
    if (session) latestQuery.session(session);
    const latestDoc = await latestQuery.exec();
    seedBalances = {
      bank: resolveLiquidBalanceInPiastres(latestDoc, 'bank'),
      cash: resolveLiquidBalanceInPiastres(latestDoc, 'cash'),
      prepaid: resolveLiquidBalanceInPiastres(latestDoc, 'prepaid'),
    };
  }

  const docsToInsert = DEFAULT_ACCOUNTS_BLUEPRINT.map((bp) => {
    const piastres = Math.round(Number(seedBalances[bp.legacyBucket]) || 0);
    return {
      user: userId,
      name: bp.name,
      accountType: bp.accountType,
      legacyBucket: bp.legacyBucket,
      currentBalanceInPiastres: piastres,
      currentBalance: fromPiastres(piastres),
      isDefault: true,
      isArchived: false,
    };
  });

  return BankAccount.insertMany(docsToInsert, session ? { session } : undefined);
};

/**
 * Single writer choke point for all BankAccount balance mutations (R5-3, R6a-3, MAJOR-1).
 *
 * Explicit per-leg resolution order:
 *  1. If a delta entry carries an explicit `bankAccountId`, apply to that account.
 *  2. Else when `isTransfer` (or both `bankAccountId` and `toBankAccountId` are supplied):
 *     - `leg === 'source'` binds strictly to `bankAccountId` (even when `isReversal === true`).
 *     - `leg === 'destination'` binds strictly to `toBankAccountId` (even when `isReversal === true`).
 *     - If `leg` is omitted: normal (`!isReversal`) maps `<0 -> bankAccountId`, `>0 -> toBankAccountId`;
 *       reversal (`isReversal`) maps `>0 -> bankAccountId`, `<0 -> toBankAccountId`.
 *  3. Else (single-leg W/T/S/na): bind to `bankAccountId` if provided, otherwise default active account
 *     in `delta.account` legacy bucket.
 */
const applyAccountDeltas = async ({
  userId,
  deltas,
  bankAccountId = null,
  toBankAccountId = null,
  isTransfer = false,
  isReversal = false,
  session = null,
  preWriteBalancesInPiastres = null,
}) => {
  if (!Array.isArray(deltas) || deltas.length === 0) {
    return [];
  }

  const activeAccounts = await ensureDefaultAccounts({
    userId,
    session,
    initialBalancesInPiastres: preWriteBalancesInPiastres,
  });

  const byId = new Map(activeAccounts.map((acc) => [String(acc._id), acc]));

  const findDefaultForBucket = (bucket) => {
    const defaultAcc = activeAccounts.find(
      (acc) => acc.legacyBucket === bucket && acc.isDefault && !acc.isArchived
    );
    if (defaultAcc) return defaultAcc;
    const anyActive = activeAccounts.find(
      (acc) => acc.legacyBucket === bucket && !acc.isArchived
    );
    if (anyActive) return anyActive;
    const anyBucket = activeAccounts.find((acc) => acc.legacyBucket === bucket);
    if (anyBucket) return anyBucket;
    throw new NotFoundError(`No BankAccount found for bucket: ${bucket}`);
  };

  const resolveExplicitOrDefault = (candidateId, bucket) => {
    if (!candidateId) {
      return findDefaultForBucket(bucket);
    }
    const found = byId.get(String(candidateId));
    if (!found) {
      throw new NotFoundError('Referenced BankAccount not found');
    }
    if (found.legacyBucket !== bucket) {
      throw new BadRequestError(
        `BankAccount "${found.name}" belongs to bucket "${found.legacyBucket}", expected "${bucket}"`
      );
    }
    return found;
  };

  const transferMode = Boolean(isTransfer || (bankAccountId && toBankAccountId));
  const aggregatedByAccountId = new Map();

  for (const entry of deltas) {
    if (!entry || !entry.account) continue;
    const deltaInPiastres = Number.isFinite(entry.deltaInPiastres)
      ? Math.round(entry.deltaInPiastres)
      : toPiastres(entry.delta || 0);
    if (deltaInPiastres === 0) continue;

    let targetAccount;
    if (entry.bankAccountId) {
      targetAccount = resolveExplicitOrDefault(entry.bankAccountId, entry.account);
    } else if (transferMode) {
      if (entry.leg === 'source') {
        targetAccount = resolveExplicitOrDefault(bankAccountId, entry.account);
      } else if (entry.leg === 'destination') {
        targetAccount = resolveExplicitOrDefault(toBankAccountId, entry.account);
      } else if (!isReversal) {
        targetAccount = resolveExplicitOrDefault(
          deltaInPiastres < 0 ? bankAccountId : toBankAccountId,
          entry.account
        );
      } else {
        targetAccount = resolveExplicitOrDefault(
          deltaInPiastres > 0 ? bankAccountId : toBankAccountId,
          entry.account
        );
      }
    } else {
      targetAccount = resolveExplicitOrDefault(bankAccountId, entry.account);
    }

    const idKey = String(targetAccount._id);
    aggregatedByAccountId.set(
      idKey,
      (aggregatedByAccountId.get(idKey) || 0) + deltaInPiastres
    );
  }

  const updatedAccounts = [];
  for (const [accountId, netPiastres] of aggregatedByAccountId.entries()) {
    if (netPiastres === 0) continue;
    const acc = byId.get(accountId);
    const nextPiastres = Math.round(Number(acc.currentBalanceInPiastres || 0)) + netPiastres;
    const nextBalance = fromPiastres(nextPiastres);

    const updateQuery = BankAccount.findOneAndUpdate(
      { _id: accountId, user: userId, deletedAt: null },
      {
        $set: {
          currentBalanceInPiastres: nextPiastres,
          currentBalance: nextBalance,
        },
      },
      { new: true, ...(session ? { session } : {}) }
    );
    const updated = await updateQuery.exec();
    if (!updated) {
      throw new NotFoundError('BankAccount not found during balance update');
    }
    acc.currentBalanceInPiastres = nextPiastres;
    acc.currentBalance = nextBalance;
    updatedAccounts.push(updated);
  }

  return updatedAccounts;
};

/**
 * Lists bank accounts for a tenant, sorted by legacyBucket, isDefault desc, name asc.
 */
const listAccounts = async ({ userId, query = {} }) => {
  const filter = { user: userId, deletedAt: null };
  if (query.includeArchived !== 'true') {
    filter.isArchived = false;
  }
  if (query.accountType) {
    filter.accountType = query.accountType;
  }
  if (query.legacyBucket) {
    filter.legacyBucket = query.legacyBucket;
  }

  const accounts = await BankAccount.find(filter)
    .sort({ legacyBucket: 1, isDefault: -1, name: 1, _id: 1 })
    .lean();

  return accounts;
};

/**
 * Fetches a single BankAccount by ID scoped atomically to the tenant (404 on IDOR).
 */
const getAccountById = async ({ userId, id }) => {
  const account = await BankAccount.findOne({ _id: id, user: userId, deletedAt: null }).lean();
  if (!account) {
    throw new NotFoundError('Bank account not found');
  }
  return account;
};

/**
 * Creates a new BankAccount with deterministic 4->3 legacyBucket mapping and default-account invariant.
 */
const createAccount = async ({ userId, data, canModify }) => {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const legacyBucket = mapAccountTypeToLegacyBucket(data.accountType);
  const openingPiastres = toPiastres(data.openingBalance || 0);

  return executeInTransaction(async (session) => {
    if (data.last4) {
      await assertUniqueLast4ForUser({
        userId,
        last4: data.last4,
        excludeModel: 'BankAccount',
        session,
      });
    }

    const existingDefault = await BankAccount.findOne({
      user: userId,
      legacyBucket,
      isDefault: true,
      isArchived: false,
      deletedAt: null,
    }).session(session);

    const shouldBeDefault = data.isDefault !== undefined ? Boolean(data.isDefault) : !existingDefault;

    if (shouldBeDefault && existingDefault) {
      await BankAccount.updateMany(
        { user: userId, legacyBucket, isDefault: true, deletedAt: null },
        { $set: { isDefault: false } },
        { session }
      );
    }

    const account = new BankAccount({
      user: userId,
      name: data.name,
      accountType: data.accountType,
      legacyBucket,
      institution: data.institution || '',
      last4: data.last4 || '',
      currentBalanceInPiastres: openingPiastres,
      currentBalance: fromPiastres(openingPiastres),
      isDefault: shouldBeDefault,
      isArchived: false,
      notes: data.notes || '',
    });

    await account.save({ session });
    return account.toObject();
  }, { userId });
};

/**
 * Updates a BankAccount, preserving sole-default and bucket invariants.
 */
const updateAccount = async ({ userId, id, data, canModify }) => {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  return executeInTransaction(async (session) => {
    const account = await BankAccount.findOne({ _id: id, user: userId, deletedAt: null }).session(session);
    if (!account) {
      throw new NotFoundError('Bank account not found');
    }

    const targetBucket =
      data.accountType !== undefined
        ? mapAccountTypeToLegacyBucket(data.accountType)
        : account.legacyBucket;

    const nextArchived = data.isArchived !== undefined ? Boolean(data.isArchived) : account.isArchived;
    const nextDefault = data.isDefault !== undefined ? Boolean(data.isDefault) : account.isDefault;

    // Guard: Cannot archive or unset default on the sole active default account in its bucket
    if (account.isDefault && (nextArchived || !nextDefault || targetBucket !== account.legacyBucket)) {
      const otherActiveCount = await BankAccount.countDocuments({
        user: userId,
        legacyBucket: account.legacyBucket,
        _id: { $ne: account._id },
        isArchived: false,
        deletedAt: null,
      }).session(session);

      if (otherActiveCount === 0) {
        throw new BadRequestError(
          'Cannot archive or unset the sole active default account in this bucket'
        );
      }

      if (nextArchived || !nextDefault) {
        // Ensure another active default exists before unsetting/archiving
        const otherDefault = await BankAccount.findOne({
          user: userId,
          legacyBucket: account.legacyBucket,
          _id: { $ne: account._id },
          isDefault: true,
          isArchived: false,
          deletedAt: null,
        }).session(session);

        if (!otherDefault) {
          throw new BadRequestError(
            'Promote another active account in this bucket as default before archiving or unsetting default'
          );
        }
      }
    }

    if (nextArchived && nextDefault) {
      throw new BadRequestError('An archived account cannot be set as the default account');
    }

    if (nextDefault) {
      await BankAccount.updateMany(
        {
          user: userId,
          legacyBucket: targetBucket,
          _id: { $ne: account._id },
          isDefault: true,
          deletedAt: null,
        },
        { $set: { isDefault: false } },
        { session }
      );
    }

    if (data.name !== undefined) account.name = data.name;
    if (data.accountType !== undefined) {
      account.accountType = data.accountType;
      account.legacyBucket = targetBucket;
    }
    if (data.institution !== undefined) account.institution = data.institution;
    if (data.last4 !== undefined) {
      const nextType = data.accountType !== undefined ? data.accountType : account.accountType;
      const trimmedLast4 = String(data.last4).trim();
      if ((nextType === 'Bank' || nextType === 'Prepaid') && !/^\d{4}$/.test(trimmedLast4)) {
        throw new BadRequestError(`last4 (4 digits) is required for ${nextType} accounts`);
      }
      if (trimmedLast4) {
        await assertUniqueLast4ForUser({
          userId,
          last4: trimmedLast4,
          excludeModel: 'BankAccount',
          excludeId: account._id,
          session,
        });
      }
      account.last4 = trimmedLast4;
    }
    if (data.notes !== undefined) account.notes = data.notes;
    account.isArchived = nextArchived;
    account.isDefault = nextDefault;

    await account.save({ session });
    return account.toObject();
  }, { userId });
};

/**
 * Soft-deletes a BankAccount.
 * MAJOR-2: Rejects with 400 if currentBalanceInPiastres !== 0 OR if sole active default account in bucket.
 */
const deleteAccount = async ({ userId, id, canModify }) => {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  return executeInTransaction(async (session) => {
    const account = await BankAccount.findOne({ _id: id, user: userId, deletedAt: null }).session(session);
    if (!account) {
      throw new NotFoundError('Bank account not found');
    }

    if (Math.round(Number(account.currentBalanceInPiastres) || 0) !== 0) {
      throw new BadRequestError(
        'Cannot delete a bank account with a non-zero balance. Transfer the balance to 0 first or archive the account instead.'
      );
    }

    if (account.isDefault) {
      const otherDefault = await BankAccount.findOne({
        user: userId,
        legacyBucket: account.legacyBucket,
        _id: { $ne: account._id },
        isDefault: true,
        isArchived: false,
        deletedAt: null,
      }).session(session);

      if (!otherDefault) {
        throw new BadRequestError(
          'Cannot delete the sole active default account in this bucket. Promote another account as default first.'
        );
      }
    }

    await account.softDelete(session);
    return { msg: 'Bank account deleted successfully' };
  }, { userId });
};

/**
 * Returns tenant liquid balances in integer piastres aggregated from active BankAccount docs
 * when `User.featureFlags.multiBankLiquidBalanceEnabled === true` (Audit v3 R6b-1 / MINOR-1).
 * Uses canonical ACCOUNT_TYPE_TO_BUCKET mapping (`Bank`->'bank', `Cash`->'cash', `Prepaid`/`EWallet`->'prepaid')
 * and includes archived accounts with non-zero balances so active bucket sums always match 0-piastre parity.
 * Returns `null` when the flag is disabled or the user has 0 BankAccount docs so callers fall back to legacy.
 *
 * @param {string|ObjectId} userId
 * @returns {Promise<{ source: 'bank_accounts', bank: number, cash: number, prepaid: number, accounts: Array }|null>}
 */
const getTenantLiquidBalancesInPiastres = async (userId) => {
  const enabled = await isMultiBankEnabled(userId);
  if (!enabled) {
    return null;
  }

  const accounts = await BankAccount.find({ user: userId, deletedAt: null })
    .select('_id name accountType legacyBucket institution last4 currentBalance currentBalanceInPiastres isDefault isArchived')
    .sort({ legacyBucket: 1, isDefault: -1, name: 1, _id: 1 })
    .lean();

  if (!Array.isArray(accounts) || accounts.length === 0) {
    return null;
  }

  const sums = { bank: 0, cash: 0, prepaid: 0 };
  for (const acc of accounts) {
    const bucket = ACCOUNT_TYPE_TO_BUCKET[acc.accountType] || acc.legacyBucket;
    if (bucket && Object.prototype.hasOwnProperty.call(sums, bucket)) {
      sums[bucket] += Math.round(Number(acc.currentBalanceInPiastres) || 0);
    }
  }

  return {
    source: 'bank_accounts',
    bank: sums.bank,
    cash: sums.cash,
    prepaid: sums.prepaid,
    accounts,
  };
};

module.exports = {
  ACCOUNT_TYPE_TO_BUCKET,
  DEFAULT_ACCOUNTS_BLUEPRINT,
  FLAG_CACHE_TTL_MS,
  mapAccountTypeToLegacyBucket,
  invalidateFeatureFlagCache,
  isMultiBankEnabled,
  setMultiBankEnabled,
  getTenantLiquidBalancesInPiastres,
  ensureDefaultAccounts,
  applyAccountDeltas,
  listAccounts,
  getAccountById,
  createAccount,
  updateAccount,
  deleteAccount,
};
