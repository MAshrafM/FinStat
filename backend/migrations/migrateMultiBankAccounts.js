// backend/migrations/migrateMultiBankAccounts.js
const mongoose = require('mongoose');
const BankAccount = require('../models/BankAccount');
const Expenditure = require('../models/Expenditure');
const { fromPiastres } = require('../utils/currencyUtils');
const {
  calculateSignedDeltas,
  executeInTransaction,
  resolveLiquidBalanceInPiastres,
} = require('../utils/ledgerHelpers');
const { ensureDefaultAccounts } = require('../services/bankAccountService');
const { assertNotMaintenanceReadOnly } = require('../middleware/maintenanceMode');
const { BadRequestError } = require('../utils/errors');
const { logger } = require('../utils/logger');

const LEGACY_BUCKETS = ['bank', 'cash', 'prepaid'];

/**
 * Returns true if an Expenditure document contains at least one finite numeric
 * running-balance checkpoint for the given legacy bucket.
 *
 * @param {Object} doc
 * @param {'bank'|'cash'|'prepaid'} bucket
 * @returns {boolean}
 */
const hasValidBucketCheckpoint = (doc, bucket) => {
  if (!doc || typeof doc !== 'object') return false;
  const candidates = [
    doc.runningBalancesInPiastres?.[bucket],
    doc.runningBalances?.[bucket],
    doc[bucket],
  ];
  return candidates.some(
    (val) => val !== undefined && val !== null && typeof val === 'number' && Number.isFinite(val)
  );
};

/**
 * Verifies exact 0-piastre per-bucket parity between active BankAccount balances
 * and the latest non-deleted Expenditure running balances for a user.
 *
 * @param {string|mongoose.Types.ObjectId} userId
 * @param {mongoose.ClientSession|null} [session=null]
 */
const verifyUserPerBucketParity = async (userId, session = null) => {
  const accQuery = BankAccount.find({ user: userId, deletedAt: null }).lean();
  if (session) accQuery.session(session);
  const accounts = await accQuery.exec();

  const accountSums = { bank: 0, cash: 0, prepaid: 0 };
  for (const acc of accounts) {
    if (LEGACY_BUCKETS.includes(acc.legacyBucket)) {
      accountSums[acc.legacyBucket] += Math.round(Number(acc.currentBalanceInPiastres) || 0);
    }
  }

  const latestQuery = Expenditure.findOne({ user: userId, deletedAt: null })
    .sort({ date: -1, _id: -1 })
    .lean();
  if (session) latestQuery.session(session);
  const latestDoc = await latestQuery.exec();

  const buckets = {};
  const driftedBuckets = [];
  for (const bucket of LEGACY_BUCKETS) {
    const ledgerInPiastres = resolveLiquidBalanceInPiastres(latestDoc, bucket);
    const accountSumInPiastres = accountSums[bucket];
    const driftInPiastres = accountSumInPiastres - ledgerInPiastres;
    buckets[bucket] = {
      accountSumInPiastres,
      ledgerInPiastres,
      driftInPiastres,
    };
    if (driftInPiastres !== 0) {
      driftedBuckets.push(bucket);
    }
  }

  const isBalanced = driftedBuckets.length === 0;
  if (!isBalanced) {
    logger.error(
      {
        module: 'migrateMultiBankAccounts',
        action: 'parityDiscrepancy',
        userId: String(userId),
        driftedBuckets,
      },
      'Per-bucket BankAccount parity discrepancy detected'
    );
  }

  return { isBalanced, driftedBuckets, buckets };
};

/**
 * Locked, idempotent chronological ledger-replay migration for a single user (Audit v3 R6a-4).
 *
 * Algorithm:
 *  1. Acquires per-user serialized ledger lock (`executeInTransaction` with `{ userId }`).
 *  2. Loads all non-deleted Expenditures sorted deterministically by `{ date: 1, _id: 1 }`.
 *  3. Independently for each bucket b in {bank, cash, prepaid}:
 *     - Locates the earliest row with a valid checkpoint for b.
 *     - If none exists and b has non-zero activity, blocks migration with a diagnostic error.
 *     - Otherwise derives pre-checkpoint balance and reverse-replays all rows before the
 *       checkpoint to compute the exact opening balance before row 0.
 *  4. Forward-replays all rows from index 0..n-1, healing drifted `runningBalancesInPiastres`
 *     and computing exact per-BankAccount balances using explicit transfer leg binding.
 *  5. Persists updates (unless `dryRun`) and verifies 0-piastre per-bucket parity.
 */
const REPLAY_PROJECTION =
  '_id date bank cash prepaid bankInPiastres cashInPiastres prepaidInPiastres runningBalances runningBalancesInPiastres transactionValue transactionValueInPiastres transactionType paymentMethod fromAccount toAccount logBankOp logCashOp logPrepaidOp bankAccountId toBankAccountId';

const migrateUserMultiBankAccounts = async ({
  userId,
  dryRun = false,
  allowDuringFreeze = false,
}) => {
  if (!dryRun) {
    assertNotMaintenanceReadOnly('migrateUserMultiBankAccounts', { allowDuringFreeze });
  }

  const runMigration = async (session) => {
      const rowsQuery = Expenditure.find({ user: userId, deletedAt: null })
        .select(REPLAY_PROJECTION)
        .sort({ date: 1, _id: 1 })
        .lean();
      if (session) rowsQuery.session(session);
      const rows = await rowsQuery.exec();

      const deltasPerRow = rows.map((row) => calculateSignedDeltas(row));

      const openingBalanceInPiastres = { bank: 0, cash: 0, prepaid: 0 };
      const blockedBuckets = [];

      for (const bucket of LEGACY_BUCKETS) {
        let cpIdx = -1;
        let hasBucketActivity = false;

        for (let i = 0; i < rows.length; i++) {
          const rowBucketDelta = deltasPerRow[i]
            .filter((d) => d.account === bucket)
            .reduce((sum, d) => sum + d.deltaInPiastres, 0);
          if (rowBucketDelta !== 0) {
            hasBucketActivity = true;
          }
          if (cpIdx === -1 && hasValidBucketCheckpoint(rows[i], bucket)) {
            cpIdx = i;
          }
        }

        if (cpIdx === -1) {
          if (hasBucketActivity) {
            blockedBuckets.push(bucket);
          } else {
            openingBalanceInPiastres[bucket] = 0;
          }
          continue;
        }

        const cpBalance = resolveLiquidBalanceInPiastres(rows[cpIdx], bucket);
        const cpRowDelta = deltasPerRow[cpIdx]
          .filter((d) => d.account === bucket)
          .reduce((sum, d) => sum + d.deltaInPiastres, 0);
        const preCheckpointBalance = cpBalance - cpRowDelta;

        // Reverse-replay all rows strictly before cpIdx so no transaction is omitted or double-counted
        let preDeltaSum = 0;
        for (let i = 0; i < cpIdx; i++) {
          for (const d of deltasPerRow[i]) {
            if (d.account === bucket) {
              preDeltaSum += d.deltaInPiastres;
            }
          }
        }

        openingBalanceInPiastres[bucket] = preCheckpointBalance - preDeltaSum;
      }

      if (blockedBuckets.length > 0) {
        logger.warn(
          {
            module: 'migrateMultiBankAccounts',
            action: 'blocked',
            userId: String(userId),
            blockedBuckets,
          },
          'Multi-Bank migration blocked due to missing bucket checkpoints'
        );
        const err = new BadRequestError(
          `Migration blocked for user ${userId}: missing valid balance checkpoint for bucket(s): ${blockedBuckets.join(', ')}`
        );
        err.blockedBuckets = blockedBuckets;
        throw err;
      }

      // Ensure default BankAccount docs exist (in dryRun, read existing or simulate defaults)
      let accounts;
      if (dryRun) {
        const accQuery = BankAccount.find({ user: userId, deletedAt: null })
          .sort({ createdAt: 1, _id: 1 })
          .lean();
        if (session) accQuery.session(session);
        accounts = await accQuery.exec();
      } else {
        accounts = await ensureDefaultAccounts({
          userId,
          session,
          initialBalancesInPiastres: openingBalanceInPiastres,
        });
      }

      const defaultByBucket = {};
      const byId = new Map();
      const replayedAccountBalances = new Map();

      for (const acc of accounts) {
        const idStr = String(acc._id);
        byId.set(idStr, acc);
        replayedAccountBalances.set(idStr, 0);
        if (acc.isDefault && !acc.isArchived && !defaultByBucket[acc.legacyBucket]) {
          defaultByBucket[acc.legacyBucket] = acc;
        }
      }
      for (const bucket of LEGACY_BUCKETS) {
        if (!defaultByBucket[bucket]) {
          defaultByBucket[bucket] =
            accounts.find((a) => a.legacyBucket === bucket && !a.isArchived) ||
            accounts.find((a) => a.legacyBucket === bucket) ||
            null;
        }
        if (defaultByBucket[bucket]) {
          const defId = String(defaultByBucket[bucket]._id);
          replayedAccountBalances.set(defId, openingBalanceInPiastres[bucket]);
        }
      }

      const running = { ...openingBalanceInPiastres };
      const healOps = [];

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const deltas = deltasPerRow[i];
        const isTransfer = Boolean(row.fromAccount && row.toAccount);

        for (const entry of deltas) {
          running[entry.account] += entry.deltaInPiastres;

          // Resolve target BankAccount using explicit transfer leg binding (MAJOR-1)
          let targetAcc = null;
          if (isTransfer) {
            if (entry.leg === 'source') {
              targetAcc = (row.bankAccountId && byId.get(String(row.bankAccountId))) || defaultByBucket[entry.account];
            } else if (entry.leg === 'destination') {
              targetAcc = (row.toBankAccountId && byId.get(String(row.toBankAccountId))) || defaultByBucket[entry.account];
            } else {
              const candidateId = entry.deltaInPiastres < 0 ? row.bankAccountId : row.toBankAccountId;
              targetAcc = (candidateId && byId.get(String(candidateId))) || defaultByBucket[entry.account];
            }
          } else {
            targetAcc = (row.bankAccountId && byId.get(String(row.bankAccountId))) || defaultByBucket[entry.account];
          }

          if (targetAcc) {
            const targetId = String(targetAcc._id);
            replayedAccountBalances.set(
              targetId,
              (replayedAccountBalances.get(targetId) || 0) + entry.deltaInPiastres
            );
          }
        }

        const needsHeal =
          row.runningBalancesInPiastres?.bank !== running.bank ||
          row.runningBalancesInPiastres?.cash !== running.cash ||
          row.runningBalancesInPiastres?.prepaid !== running.prepaid;

        if (needsHeal) {
          const nextBank = fromPiastres(running.bank);
          const nextCash = fromPiastres(running.cash);
          const nextPrepaid = fromPiastres(running.prepaid);
          healOps.push({
            updateOne: {
              filter: { _id: row._id, user: userId },
              update: {
                $set: {
                  bank: nextBank,
                  cash: nextCash,
                  prepaid: nextPrepaid,
                  bankInPiastres: running.bank,
                  cashInPiastres: running.cash,
                  prepaidInPiastres: running.prepaid,
                  runningBalances: {
                    bank: nextBank,
                    cash: nextCash,
                    prepaid: nextPrepaid,
                  },
                  runningBalancesInPiastres: {
                    bank: running.bank,
                    cash: running.cash,
                    prepaid: running.prepaid,
                  },
                },
              },
            },
          });
        }
      }

      if (!dryRun) {
        if (healOps.length > 0) {
          await Expenditure.bulkWrite(healOps, { session });
        }

        for (const [accountId, piastres] of replayedAccountBalances.entries()) {
          await BankAccount.updateOne(
            { _id: accountId, user: userId, deletedAt: null },
            {
              $set: {
                currentBalanceInPiastres: piastres,
                currentBalance: fromPiastres(piastres),
              },
            },
            { session }
          );
        }
      }

      const parity = dryRun
        ? {
            isBalanced: true,
            driftedBuckets: [],
            buckets: LEGACY_BUCKETS.reduce((acc, b) => {
              acc[b] = {
                accountSumInPiastres: running[b],
                ledgerInPiastres: running[b],
                driftInPiastres: 0,
              };
              return acc;
            }, {}),
          }
        : await verifyUserPerBucketParity(userId, session);

      if (!parity.isBalanced) {
        throw new BadRequestError(
          `Post-migration parity verification failed for user ${userId}: drifted buckets [${parity.driftedBuckets.join(', ')}]`
        );
      }

      logger.info(
        {
          module: 'migrateMultiBankAccounts',
          action: 'complete',
          userId: String(userId),
          dryRun: Boolean(dryRun),
          rowsReplayed: rows.length,
          rowsHealed: healOps.length,
          isBalanced: parity.isBalanced,
        },
        'Multi-Bank ledger-replay migration completed'
      );

      return {
        userId: String(userId),
        dryRun: Boolean(dryRun),
        rowsReplayed: rows.length,
        rowsHealed: healOps.length,
        openingBalanceInPiastres,
        finalBalancesInPiastres: running,
        parity,
      };
  };

  if (dryRun) {
    return runMigration(null);
  }
  return executeInTransaction(runMigration, { userId });
};

// Optional CLI runner: `node backend/migrations/migrateMultiBankAccounts.js --userId=<id> [--dry-run]`
if (require.main === module) {
  (async () => {
    const connectDB = require('../config/db');
    await connectDB();
    const args = process.argv.slice(2);
    const dryRun = args.includes('--dry-run');
    const allowDuringFreeze = args.includes('--allow-during-freeze');
    const userArg = args.find((a) => a.startsWith('--userId='));
    if (!userArg) {
      logger.error({ module: 'migrateMultiBankAccounts' }, 'Missing required --userId=<id> argument');
      process.exit(1);
    }
    const userId = userArg.split('=')[1];
    try {
      await migrateUserMultiBankAccounts({ userId, dryRun, allowDuringFreeze });
      await mongoose.disconnect();
      process.exit(0);
    } catch (err) {
      logger.error({ module: 'migrateMultiBankAccounts', err }, 'Migration failed');
      await mongoose.disconnect();
      process.exit(1);
    }
  })();
}

module.exports = {
  LEGACY_BUCKETS,
  hasValidBucketCheckpoint,
  verifyUserPerBucketParity,
  migrateUserMultiBankAccounts,
};
