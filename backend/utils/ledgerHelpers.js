// backend/utils/ledgerHelpers.js
const mongoose = require('mongoose');
const Expenditure = require('../models/Expenditure');
const User = require('../models/User');
const { BadRequestError } = require('./errors');
const { toPiastres, fromPiastres } = require('./currencyUtils');
const { logger } = require('./logger');

/**
 * Normalizes paymentMethod / account string to lowercase account key.
 * @param {string} paymentMethod - 'Bank', 'Cash', 'Prepaid' (or lowercase)
 * @returns {'bank' | 'cash' | 'prepaid'}
 */
const normalizeAccount = (paymentMethod) => {
  if (!paymentMethod || typeof paymentMethod !== 'string') {
    throw new BadRequestError('Payment method / account is required and must be a string');
  }
  const normalized = paymentMethod.trim().toLowerCase();
  if (['bank', 'cash', 'prepaid'].includes(normalized)) {
    return normalized;
  }
  throw new BadRequestError(`Invalid payment method / account: ${paymentMethod}. Must be Bank, Cash, or Prepaid.`);
};

/**
 * Maps payment method to standard account fields with the other two accounts zeroed out.
 * @param {string} paymentMethod
 * @param {number} transactionValue
 * @returns {{ bank: number, cash: number, prepaid: number }}
 */
const mapAccountFields = (paymentMethod, transactionValue) => {
  const account = normalizeAccount(paymentMethod);
  const val = Number(transactionValue) || 0;
  return {
    bank: account === 'bank' ? val : 0,
    cash: account === 'cash' ? val : 0,
    prepaid: account === 'prepaid' ? val : 0,
  };
};

/**
 * Calculates signed balance deltas across all accounts in both decimal EGP and integer piastres.
 * @param {Object} tx
 * @returns {Array<{ account: 'bank' | 'cash' | 'prepaid', delta: number, deltaInPiastres: number }>}
 */
const calculateSignedDeltas = (tx) => {
  const {
    transactionType,
    transactionValue,
    paymentMethod,
    logBankOp,
    logCashOp,
    logPrepaidOp,
    fromAccount,
    toAccount,
    bankAccountId,
    toBankAccountId,
  } = tx;
  const absValue = Math.abs(Number(transactionValue) || 0);
  const absPiastres = toPiastres(absValue);
  const deltas = [];

  if (paymentMethod && paymentMethod.trim().toLowerCase() === 'credit card') {
    return deltas; // Credit Card purchases are liabilities, no ledger delta
  }

  if (transactionType === 'T') {
    const acc = normalizeAccount(paymentMethod || 'Bank');
    deltas.push({ account: acc, delta: absValue, deltaInPiastres: absPiastres });
  } else if (transactionType === 'W') {
    const acc = normalizeAccount(paymentMethod || 'Bank');
    deltas.push({ account: acc, delta: -absValue, deltaInPiastres: -absPiastres });
  } else if (transactionType === 'S') {
    const acc = normalizeAccount(paymentMethod || 'Bank');
    deltas.push({ account: acc, delta: -absValue, deltaInPiastres: -absPiastres });
  } else if (transactionType === 'na') {
    // Log / Inter-account transfer
    if (fromAccount && toAccount) {
      const normFrom = normalizeAccount(fromAccount);
      const normTo = normalizeAccount(toAccount);
      const hasDistinctAccounts = Boolean(
        bankAccountId && toBankAccountId && String(bankAccountId) !== String(toBankAccountId)
      );
      // AUD2-FUNC-022 + Audit v3 R5-2: Self-transfer produces zero net delta unless distinct BankAccount IDs are provided
      if (normFrom === normTo && !hasDistinctAccounts) {
        return deltas;
      }
      deltas.push({ account: normFrom, delta: -absValue, deltaInPiastres: -absPiastres, leg: 'source' });
      deltas.push({ account: normTo, delta: absValue, deltaInPiastres: absPiastres, leg: 'destination' });
    } else {
      let hasOp = false;

      if (logBankOp === '+') {
        deltas.push({ account: 'bank', delta: absValue, deltaInPiastres: absPiastres });
        hasOp = true;
      } else if (logBankOp === '-') {
        deltas.push({ account: 'bank', delta: -absValue, deltaInPiastres: -absPiastres });
        hasOp = true;
      }

      if (logCashOp === '+') {
        deltas.push({ account: 'cash', delta: absValue, deltaInPiastres: absPiastres });
        hasOp = true;
      } else if (logCashOp === '-') {
        deltas.push({ account: 'cash', delta: -absValue, deltaInPiastres: -absPiastres });
        hasOp = true;
      }

      if (logPrepaidOp === '+') {
        deltas.push({ account: 'prepaid', delta: absValue, deltaInPiastres: absPiastres });
        hasOp = true;
      } else if (logPrepaidOp === '-') {
        deltas.push({ account: 'prepaid', delta: -absValue, deltaInPiastres: -absPiastres });
        hasOp = true;
      }

      // Default fallback if no specific ops provided
      if (!hasOp) {
        const acc = normalizeAccount(paymentMethod || 'Bank');
        deltas.push({ account: acc, delta: absValue, deltaInPiastres: absPiastres });
      }
    }
  } else {
    const acc = normalizeAccount(paymentMethod || 'Bank');
    deltas.push({ account: acc, delta: -absValue, deltaInPiastres: -absPiastres });
  }

  return deltas;
};

/**
 * Backward compatibility wrapper for calculateSignedDeltas
 */
const calculateSignedDelta = (paymentMethod, transactionType, transactionValue) => {
  const deltas = calculateSignedDeltas({ paymentMethod, transactionType, transactionValue });
  return {
    account: deltas[0]?.account || 'bank',
    delta: deltas[0]?.delta || 0,
    value: Math.abs(Number(transactionValue) || 0),
  };
};

/**
 * Finds the immediately preceding non-deleted transaction for a user relative to a given date and tie-breaker ID.
 * @param {string|mongoose.Types.ObjectId} userId
 * @param {Date|string} date
 * @param {string|mongoose.Types.ObjectId|null} excludeId
 * @param {mongoose.ClientSession|null} session
 * @returns {Promise<{ bank: number, cash: number, prepaid: number, bankInPiastres: number, cashInPiastres: number, prepaidInPiastres: number }>}
 */
const calculatePreviousBalance = async (userId, date, excludeId = null, session = null) => {
  const targetDate = new Date(date);
  const query = { user: userId, deletedAt: null };

  if (excludeId) {
    query._id = { $ne: excludeId };
    query.$or = [
      { date: { $lt: targetDate } },
      { date: targetDate, _id: { $lt: excludeId } },
    ];
  } else {
    query.date = { $lte: targetDate };
  }

  const findQuery = Expenditure.findOne(query).sort({ date: -1, _id: -1 });
  if (session) {
    findQuery.session(session);
  }

  const prevDoc = await findQuery.exec();
  if (!prevDoc) {
    return {
      bank: 0,
      cash: 0,
      prepaid: 0,
      bankInPiastres: 0,
      cashInPiastres: 0,
      prepaidInPiastres: 0,
    };
  }

  const bank = prevDoc.runningBalances?.bank ?? prevDoc.bank ?? 0;
  const cash = prevDoc.runningBalances?.cash ?? prevDoc.cash ?? 0;
  const prepaid = prevDoc.runningBalances?.prepaid ?? prevDoc.prepaid ?? 0;

  return {
    bank,
    cash,
    prepaid,
    bankInPiastres: resolveLiquidBalanceInPiastres(prevDoc, 'bank'),
    cashInPiastres: resolveLiquidBalanceInPiastres(prevDoc, 'cash'),
    prepaidInPiastres: resolveLiquidBalanceInPiastres(prevDoc, 'prepaid'),
  };
};

/**
 * Resolves a liquid bucket running balance in integer piastres safely.
 * Prefers `runningBalancesInPiastres[key]` when in sync with decimal `runningBalances[key]`
 * (<= 1 piastre tolerance), and falls back to `toPiastres(runningBalances[key] ?? doc[key])`
 * when legacy Mongoose default-0 drift caused `runningBalancesInPiastres` to diverge.
 *
 * @param {Object|null} doc
 * @param {'bank'|'cash'|'prepaid'} key
 * @returns {number}
 */
const resolveLiquidBalanceInPiastres = (doc, key) => {
  if (!doc) return 0;
  const rawEgp = doc.runningBalances?.[key] ?? doc[key];
  const hasEgp = rawEgp !== undefined && rawEgp !== null && Number.isFinite(Number(rawEgp));
  const rawPiastres = doc.runningBalancesInPiastres?.[key];
  const hasPiastres = rawPiastres !== undefined && rawPiastres !== null && Number.isFinite(Number(rawPiastres));

  if (hasEgp && hasPiastres) {
    const expectedPiastres = toPiastres(Number(rawEgp));
    const actualPiastres = Math.round(Number(rawPiastres));
    if (expectedPiastres === 0 && actualPiastres !== 0) {
      return actualPiastres;
    }
    if (Math.abs(actualPiastres - expectedPiastres) <= 1) {
      return actualPiastres;
    }
    return expectedPiastres;
  }
  if (hasPiastres) return Math.round(Number(rawPiastres));
  if (hasEgp) return toPiastres(Number(rawEgp));
  return 0;
};

/**
 * Propagates a balance delta to all subsequent non-deleted transactions for a specific account.
 * Updates both decimal EGP fields and integer piastres fields.
 * @param {string|mongoose.Types.ObjectId} userId
 * @param {string} account - 'bank' | 'cash' | 'prepaid'
 * @param {Date|string} date
 * @param {number} changeAmount - signed amount to increment/decrement
 * @param {string|mongoose.Types.ObjectId|null} excludeId
 * @param {mongoose.ClientSession|null} session
 * @returns {Promise<any>}
 */
const propagateBalanceChange = async (
  userId,
  account,
  date,
  changeAmount,
  excludeId = null,
  session = null
) => {
  if (!changeAmount || changeAmount === 0) {
    return { modifiedCount: 0 };
  }

  if (!account || account.trim().toLowerCase() === 'credit card' || account.trim().toLowerCase() === 'creditcard') {
    return { modifiedCount: 0 };
  }

  const acc = normalizeAccount(account);
  const changePiastres = toPiastres(changeAmount);
  // AUD2-FUNC-022: Derive float EGP delta directly from integer piastres to prevent float/piastre drift
  const normalizedChange = fromPiastres(changePiastres);
  const targetDate = new Date(date);
  const query = { user: userId, deletedAt: null };

  if (excludeId) {
    query._id = { $ne: excludeId };
    query.$or = [
      { date: { $gt: targetDate } },
      { date: targetDate, _id: { $gt: excludeId } },
    ];
  } else {
    query.date = { $gt: targetDate };
  }

  const updateOp = {
    $inc: {
      [`runningBalances.${acc}`]: normalizedChange,
      [`runningBalancesInPiastres.${acc}`]: changePiastres,
      [acc]: normalizedChange,
      [`${acc}InPiastres`]: changePiastres,
    },
  };

  const updateQuery = Expenditure.updateMany(query, updateOp);
  if (session) {
    updateQuery.session(session);
  }

  return await updateQuery.exec();
};

/**
 * Propagates multiple account deltas to all subsequent transactions.
 * @param {string|mongoose.Types.ObjectId} userId
 * @param {Array<{ account: string, delta: number }>} deltas
 * @param {Date|string} date
 * @param {string|mongoose.Types.ObjectId|null} excludeId
 * @param {mongoose.ClientSession|null} session
 * @returns {Promise<void>}
 */
const propagateBalanceChanges = async (userId, deltas, date, excludeId = null, session = null) => {
  if (!Array.isArray(deltas) || deltas.length === 0) return;
  const netByAccount = new Map();
  for (const { account, delta, deltaInPiastres } of deltas) {
    if (!account) continue;
    const piastres = Number.isFinite(deltaInPiastres) ? deltaInPiastres : toPiastres(delta || 0);
    netByAccount.set(account, (netByAccount.get(account) || 0) + piastres);
  }
  for (const [account, netPiastres] of netByAccount.entries()) {
    if (netPiastres !== 0) {
      await propagateBalanceChange(userId, account, date, fromPiastres(netPiastres), excludeId, session);
    }
  }
};

/**
 * Acquires a per-user serialized ledger write lock inside an active MongoDB transaction
 * by incrementing `User.ledgerVersion`. Concurrent transactions for the same user
 * immediately trigger a WriteConflict (TransientTransactionError) and retry serially.
 *
 * @param {string|mongoose.Types.ObjectId} userId
 * @param {mongoose.ClientSession} session
 * @returns {Promise<void>}
 */
const acquireUserLedgerLock = async (userId, session) => {
  if (!userId || !session) return;
  await User.findOneAndUpdate(
    { _id: userId },
    { $inc: { ledgerVersion: 1 } },
    { session, new: true, projection: { _id: 1, ledgerVersion: 1 } }
  );
};

const txMetrics = {
  started: 0,
  committed: 0,
  retried: 0,
  aborted: 0,
};

const getTransactionMetrics = () => ({ ...txMetrics });

const resetTransactionMetrics = () => {
  txMetrics.started = 0;
  txMetrics.committed = 0;
  txMetrics.retried = 0;
  txMetrics.aborted = 0;
};

/**
 * Executes a work function inside an ACID MongoDB replica-set transaction using
 * `session.withTransaction()` (automatic retries for TransientTransactionError &
 * UnknownTransactionCommitResult). Fails closed on unsupported topologies.
 *
 * @param {Function} workFn - async (session) => result
 * @param {Object} [options={}]
 * @param {string|mongoose.Types.ObjectId|null} [options.userId=null] - User ID for per-user ledger serialization
 * @param {boolean} [options.acquireLedgerLock=Boolean(userId)] - Whether to increment User.ledgerVersion at tx start
 * @returns {Promise<any>}
 */
const executeInTransaction = async (workFn, options = {}) => {
  const { userId = null, acquireLedgerLock = Boolean(userId) } = options;
  const session = await mongoose.startSession();
  const startedAt = Date.now();
  let attempt = 0;
  let result;

  txMetrics.started += 1;

  try {
    await session.withTransaction(
      async () => {
        attempt += 1;
        if (attempt > 1) {
          txMetrics.retried += 1;
          logger.warn(
            { module: 'ledgerHelpers', attempt, userId: userId ? String(userId) : null },
            'Retrying MongoDB transaction after transient conflict'
          );
        }
        if (acquireLedgerLock && userId) {
          await acquireUserLedgerLock(userId, session);
        }
        result = await workFn(session);
      },
      {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary',
      }
    );
    txMetrics.committed += 1;
    return result;
  } catch (error) {
    txMetrics.aborted += 1;
    logger.error(
      {
        module: 'ledgerHelpers',
        err: error,
        attempt,
        durationMs: Date.now() - startedAt,
        userId: userId ? String(userId) : null,
        errorCode: error?.code,
        errorLabels: error?.errorLabels,
      },
      'MongoDB transaction aborted'
    );
    throw error;
  } finally {
    await session.endSession();
  }
};

const withSession = (query, session) =>
  query && typeof query.session === 'function' ? query.session(session) : query;

module.exports = {
  normalizeAccount,
  mapAccountFields,
  calculateSignedDelta,
  calculateSignedDeltas,
  calculatePreviousBalance,
  resolveLiquidBalanceInPiastres,
  propagateBalanceChange,
  propagateBalanceChanges,
  acquireUserLedgerLock,
  executeInTransaction,
  getTransactionMetrics,
  resetTransactionMetrics,
  withSession,
};
