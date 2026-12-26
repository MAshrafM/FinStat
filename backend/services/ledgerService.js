// backend/services/ledgerService.js
const Expenditure = require('../models/Expenditure');
const RecurringBill = require('../models/RecurringBill');
const CreditCard = require('../models/CreditCard');
const CardTransaction = require('../models/CardTransaction');
const CategorizationRule = require('../models/CategorizationRule');
const { logger } = require('../utils/logger');
const {
  normalizeAccount,
  calculateSignedDeltas,
  calculatePreviousBalance,
  propagateBalanceChanges,
  executeInTransaction,
} = require('../utils/ledgerHelpers');
const { applyAccountDeltas } = require('./bankAccountService');
const { toPiastres, fromPiastres } = require('../utils/currencyUtils');
const { evaluateRules } = require('../utils/ruleEngine');
const { validateSplits } = require('../utils/splitValidator');
const { resolveExchangeRate } = require('../utils/exchangeRateResolver');
const { isBridgeRecord } = require('../utils/incomeBridge');
const { createExpenditureFromCardTransaction } = require('../utils/cardPaymentBridge');
const { escapeRegex } = require('../utils/requestHelpers');
const {
  BadRequestError,
  NotFoundError,
  ForbiddenError,
  ConflictError,
} = require('../utils/errors');

/**
 * Normalizes date to 12:00:00 UTC to prevent timezone shifts.
 * @param {Date|string} dateInput
 * @returns {Date}
 */
const parseToMiddayUtc = (dateInput) => {
  const d = new Date(dateInput);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12, 0, 0, 0));
};

/**
 * Calculates next due date for recurring bill based on frequency and target due day.
 * @param {Date|string} currentDate
 * @param {string} frequency
 * @param {number} dueDay
 * @returns {Date}
 */
function advanceNextDueDate(currentDate, frequency, dueDay) {
  const d = new Date(currentDate);
  if (frequency === 'weekly') {
    return new Date(d.getTime() + 7 * 24 * 60 * 60 * 1000);
  }

  let targetYear = d.getUTCFullYear();
  let targetMonth = d.getUTCMonth();

  if (frequency === 'monthly') targetMonth += 1;
  else if (frequency === 'quarterly') targetMonth += 3;
  else if (frequency === 'yearly') targetYear += 1;

  // Normalize month overflow
  const normalizedDate = new Date(Date.UTC(targetYear, targetMonth, 1));
  const year = normalizedDate.getUTCFullYear();
  const month = normalizedDate.getUTCMonth();

  // Days in target month: day 0 of following month
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const clampedDay = Math.min(dueDay, daysInMonth);

  return new Date(Date.UTC(year, month, clampedDay, 12, 0, 0, 0));
}

/**
 * Retrieves recurring expenditure templates.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @returns {Promise<Array>}
 */
const getRecurringTemplate = async ({ userId }) => {
  return Expenditure.find({
    user: userId,
    isRecurring: true,
    deletedAt: null,
  }).sort({ date: -1, _id: -1 });
};

/**
 * Retrieves all non-deleted expenditures without pagination (clamped to 1000 lean docs).
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {number} [params.requestedLimit]
 * @returns {Promise<{ expenditures: Array, truncated: boolean }>}
 */
const getAllExpenditures = async ({ userId, requestedLimit }) => {
  const parsedLimit = parseInt(requestedLimit, 10);
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 1000) : 1000;
  const raw = await Expenditure.find({ user: userId, deletedAt: null })
    .sort({ date: -1, _id: -1 })
    .limit(limit + 1)
    .lean();
  const truncated = raw.length > limit;
  if (truncated) raw.pop();

  return { expenditures: raw, truncated };
};

/**
 * Retrieves chronologically latest expenditure record for balance snapshot.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @returns {Promise<Expenditure|null>}
 */
const getLatestBalances = async ({ userId }) => {
  return Expenditure.findOne({ user: userId, deletedAt: null }).sort({ date: -1, _id: -1 });
};

/**
 * Retrieves paginated list of active expenditures with filter criteria.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {Object} [params.query]
 * @returns {Promise<{ data: Array, total: number, page: number, totalPages: number }>}
 */
const listExpenditures = async ({ userId, query = {} }) => {
  const page = Number(query.page) || 1;
  const limit = Number(query.limit) || 25;
  const skip = (page - 1) * limit;

  const mongoQuery = { user: userId, deletedAt: null };
  if (query.isRecurring !== undefined) {
    mongoQuery.isRecurring = query.isRecurring;
  }
  if (query.type && query.type !== 'all') {
    if (['Prepaid', 'Bank', 'Cash', 'Credit Card'].includes(query.type)) {
      mongoQuery.paymentMethod = query.type;
    } else if (['W', 'T', 'S', 'na'].includes(query.type)) {
      mongoQuery.transactionType = query.type;
    } else {
      mongoQuery.categories = query.type;
    }
  }

  // Multi-facet filters (FEAT2-005)
  if (query.search) {
    const safeSearch = escapeRegex(String(query.search).trim().slice(0, 100));
    if (safeSearch) {
      mongoQuery.$or = [
        { description: { $regex: safeSearch, $options: 'i' } },
        { categories: { $regex: safeSearch, $options: 'i' } },
      ];
    }
  }
  if (query.category && query.category !== 'all') {
    mongoQuery.categories = query.category;
  }
  if (query.paymentMethod && query.paymentMethod !== 'all') {
    mongoQuery.paymentMethod = query.paymentMethod;
  }
  if (query.startDate || query.endDate) {
    mongoQuery.date = {};
    if (query.startDate) {
      const start = new Date(query.startDate);
      start.setUTCHours(0, 0, 0, 0);
      mongoQuery.date.$gte = start;
    }
    if (query.endDate) {
      const end = new Date(query.endDate);
      end.setUTCHours(23, 59, 59, 999);
      mongoQuery.date.$lte = end;
    }
  }
  if (query.minAmount !== undefined || query.maxAmount !== undefined) {
    mongoQuery.transactionValue = {};
    if (query.minAmount !== undefined) {
      mongoQuery.transactionValue.$gte = Number(query.minAmount);
    }
    if (query.maxAmount !== undefined) {
      mongoQuery.transactionValue.$lte = Number(query.maxAmount);
    }
  }

  const total = await Expenditure.countDocuments(mongoQuery);
  const expenditures = await Expenditure.find(mongoQuery)
    .sort({ date: -1, _id: -1 })
    .skip(skip)
    .limit(limit);

  return {
    data: expenditures,
    total,
    page,
    totalPages: Math.ceil(total / limit) || 1,
  };
};

/**
 * Validates transfer endpoints to allow distinct same-bucket BankAccount transfers (e.g. CIB -> NBE)
 * while rejecting same-account transfers (R5-2 / AUD2-FUNC-022).
 */
const assertNotSelfTransfer = ({ fromAccount, toAccount, bankAccountId, toBankAccountId }) => {
  if (bankAccountId && toBankAccountId) {
    if (String(bankAccountId) === String(toBankAccountId)) {
      throw new BadRequestError('Self-transfers (source and destination account being the same) are not allowed');
    }
    return;
  }
  if (fromAccount && toAccount && normalizeAccount(fromAccount) === normalizeAccount(toAccount)) {
    throw new BadRequestError('Self-transfers (fromAccount and toAccount being the same) are not allowed');
  }
};

/**
 * Creates expenditure record and propagates running balance changes across ledger.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {Object} params.data
 * @param {string} [params.userRole='viewer']
 * @param {boolean} params.canModify
 * @returns {Promise<Expenditure>}
 */
const createExpenditure = async ({ userId, data, userRole = 'viewer', canModify, onBeforeCommit = null }) => {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  // AUD2-FUNC-022 + Audit v3 R5-2: Reject self-transfers before entering transaction
  assertNotSelfTransfer({
    fromAccount: data.fromAccount,
    toAccount: data.toAccount,
    bankAccountId: data.bankAccountId,
    toBankAccountId: data.toBankAccountId,
  });

  const currency = (data.currency || 'EGP').trim().toUpperCase();
  let finalExchangeRate = 1;
  let finalForeignAmount = null;
  let finalTransactionValue;

  if (currency !== 'EGP') {
    const rateInfo = await resolveExchangeRate(
      currency,
      data.date,
      data.exchangeRateSnapshot,
      userRole
    );
    finalExchangeRate = rateInfo.rate;
    finalForeignAmount = data.foreignAmount;

    if (userRole === 'admin' && data.transactionValue !== undefined) {
      finalTransactionValue = data.transactionValue;
    } else {
      finalTransactionValue = Number((finalForeignAmount * finalExchangeRate).toFixed(2));
    }
  } else {
    finalExchangeRate = 1;
    finalForeignAmount = null;
    finalTransactionValue = data.transactionValue;
  }

  // If splits are provided, validate that sum equals finalTransactionValue
  if (data.splits && data.splits.length > 0) {
    const splitValidation = validateSplits(finalTransactionValue, data.splits);
    if (!splitValidation.isValid) {
      throw new BadRequestError(splitValidation.error);
    }
    // Synchronize categories from splits if not explicitly specified
    if (
      !data.categories ||
      data.categories.length === 0 ||
      (data.categories.length === 1 && data.categories[0] === 'Other')
    ) {
      data.categories = Array.from(new Set(data.splits.map((s) => s.category)));
    }
  } else {
    // Auto-categorize via active rules if category was left as default 'Other'
    if (
      !data.categories ||
      data.categories.length === 0 ||
      (data.categories.length === 1 && data.categories[0] === 'Other')
    ) {
      const activeRules = await CategorizationRule.find({
        user: userId,
        isActive: true,
        deletedAt: null,
      }).sort({ priority: -1, createdAt: -1 });

      const match = evaluateRules(data, activeRules);
      if (match) {
        data.categories = [match.category];
      }
    }
  }

  return executeInTransaction(async (session) => {
    const newExpenditure = new Expenditure({
      ...data,
      user: userId,
      date: new Date(data.date),
      currency,
      foreignAmount: finalForeignAmount,
      exchangeRateSnapshot: finalExchangeRate,
      transactionValue: finalTransactionValue,
      transactionValueInPiastres: toPiastres(finalTransactionValue),
    });

    const prevBalances = await calculatePreviousBalance(
      userId,
      newExpenditure.date,
      newExpenditure._id,
      session
    );

    const deltas = calculateSignedDeltas(newExpenditure);

    const updatedRunningBalances = {
      bank: prevBalances.bank,
      cash: prevBalances.cash,
      prepaid: prevBalances.prepaid,
    };
    const updatedRunningBalancesInPiastres = {
      bank: prevBalances.bankInPiastres,
      cash: prevBalances.cashInPiastres,
      prepaid: prevBalances.prepaidInPiastres,
    };

    for (const { account, delta, deltaInPiastres } of deltas) {
      updatedRunningBalances[account] = (updatedRunningBalances[account] || 0) + delta;
      updatedRunningBalancesInPiastres[account] = (updatedRunningBalancesInPiastres[account] || 0) + deltaInPiastres;
    }

    newExpenditure.runningBalances = updatedRunningBalances;
    newExpenditure.runningBalancesInPiastres = updatedRunningBalancesInPiastres;
    newExpenditure.bank = updatedRunningBalances.bank;
    newExpenditure.bankInPiastres = updatedRunningBalancesInPiastres.bank;
    newExpenditure.cash = updatedRunningBalances.cash;
    newExpenditure.cashInPiastres = updatedRunningBalancesInPiastres.cash;
    newExpenditure.prepaid = updatedRunningBalances.prepaid;
    newExpenditure.prepaidInPiastres = updatedRunningBalancesInPiastres.prepaid;

    await applyAccountDeltas({
      userId,
      deltas,
      bankAccountId: newExpenditure.bankAccountId || null,
      toBankAccountId: newExpenditure.toBankAccountId || null,
      isTransfer: Boolean(newExpenditure.fromAccount && newExpenditure.toAccount),
      session,
    });

    await newExpenditure.save(session ? { session } : undefined);

    await propagateBalanceChanges(
      userId,
      deltas,
      newExpenditure.date,
      newExpenditure._id,
      session
    );

    if (onBeforeCommit) {
      await onBeforeCommit(session, newExpenditure);
    }

    return newExpenditure;
  }, { userId });
};

/**
 * Bulk updates categories for selected expenditures.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {Array<string>} params.ids
 * @param {string} params.category
 * @param {boolean} params.canModify
 * @returns {Promise<{ success: boolean, matchedCount: number, modifiedCount: number }>}
 */
const bulkUpdateCategory = async ({ userId, ids, category, canModify }) => {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const result = await Expenditure.updateMany(
    {
      _id: { $in: ids },
      user: userId,
      deletedAt: null,
    },
    {
      $set: { categories: [category] },
    }
  );

  return {
    success: true,
    matchedCount: result.matchedCount,
    modifiedCount: result.modifiedCount,
  };
};

/**
 * Bulk soft-deletes expenditures and reverts balance propagation within transaction.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {Array<string>} params.ids
 * @param {boolean} params.canModify
 * @returns {Promise<{ success: boolean, deletedCount: number }>}
 */
const bulkDeleteExpenditures = async ({ userId, ids, canModify, onBeforeCommit = null }) => {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const deletedCount = await executeInTransaction(async (session) => {
    const expenditures = await Expenditure.find({
      _id: { $in: ids },
      user: userId,
      deletedAt: null,
    })
      .sort({ date: 1, _id: 1 })
      .session(session);

    if (expenditures.length === 0) {
      return 0;
    }

    const linkedDoc = expenditures.find(isBridgeRecord);
    if (linkedDoc) {
      throw new BadRequestError(
        'Cannot delete auto-generated settlement transactions directly. Please manage or delete the source record (paycheck, gold holding, or certificate).'
      );
    }

    for (const exp of expenditures) {
      const deltas = calculateSignedDeltas(exp);
      const revertedDeltas = deltas.map(({ account, delta, deltaInPiastres, leg }) => ({
        account,
        delta: -delta,
        deltaInPiastres: -deltaInPiastres,
        ...(leg ? { leg } : {}),
      }));

      await applyAccountDeltas({
        userId: exp.user,
        deltas: revertedDeltas,
        bankAccountId: exp.bankAccountId || null,
        toBankAccountId: exp.toBankAccountId || null,
        isTransfer: Boolean(exp.fromAccount && exp.toAccount),
        isReversal: true,
        session,
      });

      await propagateBalanceChanges(
        exp.user,
        revertedDeltas,
        exp.date,
        exp._id,
        session
      );

      await exp.softDelete(session);
    }

    if (onBeforeCommit) {
      await onBeforeCommit(session, { success: true, deletedCount: expenditures.length });
    }

    return expenditures.length;
  }, { userId });

  return {
    success: true,
    deletedCount,
  };
};

/**
 * Retrieves upcoming recurring bills due within specified days.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {number} [params.days=3]
 * @returns {Promise<{ bills: Array, upcomingCount: number, totalDue: number }>}
 */
const getUpcomingBills = async ({ userId, days = 3 }) => {
  const now = new Date();
  const threshold = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

  const bills = await RecurringBill.find({
    user: userId,
    deletedAt: null,
    isActive: true,
    nextDueDate: { $lte: threshold },
  }).sort({ nextDueDate: 1, _id: 1 }).lean();

  const totalDue = bills.reduce((sum, b) => sum + (b.amount || 0), 0);
  return {
    bills,
    upcomingCount: bills.length,
    totalDue,
  };
};

/**
 * Lists recurring bills for user with optional isActive filter.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {Object} [params.query]
 * @returns {Promise<{ bills: Array }>}
 */
const listRecurringBills = async ({ userId, query = {} }) => {
  const mongoQuery = { user: userId, deletedAt: null };
  if (query.isActive !== undefined) {
    mongoQuery.isActive = query.isActive === 'true';
  }
  const bills = await RecurringBill.find(mongoQuery).sort({ nextDueDate: 1, _id: 1 }).lean();
  return { bills };
};

/**
 * Creates new recurring bill schedule.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {Object} params.data
 * @param {boolean} params.canModify
 * @returns {Promise<{ msg: string, bill: RecurringBill }>}
 */
const createRecurringBill = async ({ userId, data, canModify }) => {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const paymentMethod = data.paymentMethod || 'Bank';
  let creditCardId = null;
  let autoPay = false;

  if (paymentMethod === 'CreditCard') {
    if (!data.creditCardId) {
      throw new BadRequestError('A credit card must be selected when payment method is CreditCard');
    }
    const card = await CreditCard.findOne({ _id: data.creditCardId, user: userId, deletedAt: null }).lean();
    if (!card) {
      throw new NotFoundError('Selected credit card not found');
    }
    creditCardId = card._id;
    autoPay = Boolean(data.autoPay);
  }

  const amountInPiastres = Math.round(data.amount * 100);
  const nextDueDate = parseToMiddayUtc(data.nextDueDate);

  const bill = await RecurringBill.create({
    ...data,
    user: userId,
    paymentMethod,
    creditCardId,
    autoPay,
    amountInPiastres,
    nextDueDate,
  });

  return { msg: 'Recurring bill created successfully', bill };
};

/**
 * Retrieves single recurring bill by ID.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {ObjectId|string} params.id
 * @returns {Promise<{ bill: RecurringBill }>}
 */
const getRecurringBillById = async ({ userId, id }) => {
  const bill = await RecurringBill.findOne({ _id: id, user: userId, deletedAt: null });
  if (!bill) {
    throw new NotFoundError('Recurring bill not found');
  }
  return { bill };
};

/**
 * Updates recurring bill schedule.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {ObjectId|string} params.id
 * @param {Object} params.data
 * @param {boolean} params.canModify
 * @returns {Promise<{ msg: string, bill: RecurringBill }>}
 */
const updateRecurringBill = async ({ userId, id, data, canModify }) => {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const bill = await RecurringBill.findOne({ _id: id, user: userId, deletedAt: null });
  if (!bill) {
    throw new NotFoundError('Recurring bill not found');
  }

  const updatePayload = { ...data };
  if (updatePayload.amount !== undefined) {
    updatePayload.amountInPiastres = Math.round(updatePayload.amount * 100);
  }
  if (updatePayload.nextDueDate !== undefined) {
    updatePayload.nextDueDate = parseToMiddayUtc(updatePayload.nextDueDate);
  }

  const effectiveMethod = updatePayload.paymentMethod || bill.paymentMethod;
  if (effectiveMethod === 'CreditCard') {
    const targetCardId = updatePayload.creditCardId !== undefined ? updatePayload.creditCardId : bill.creditCardId;
    if (!targetCardId) {
      throw new BadRequestError('A credit card must be selected when payment method is CreditCard');
    }
    const card = await CreditCard.findOne({ _id: targetCardId, user: userId, deletedAt: null }).lean();
    if (!card) {
      throw new NotFoundError('Selected credit card not found');
    }
    updatePayload.creditCardId = card._id;
  } else if (updatePayload.paymentMethod && updatePayload.paymentMethod !== 'CreditCard') {
    updatePayload.creditCardId = null;
    updatePayload.autoPay = false;
  }

  Object.assign(bill, updatePayload);
  await bill.save();

  return { msg: 'Recurring bill updated successfully', bill };
};

/**
 * Soft deletes recurring bill.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {ObjectId|string} params.id
 * @param {boolean} params.canModify
 * @returns {Promise<{ msg: string }>}
 */
const deleteRecurringBill = async ({ userId, id, canModify }) => {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const bill = await RecurringBill.findOne({ _id: id, user: userId, deletedAt: null });
  if (!bill) {
    throw new NotFoundError('Recurring bill not found');
  }

  await bill.softDelete();
  return { msg: 'Recurring bill soft-deleted successfully' };
};

/**
 * Atomically pays recurring bill, creates expenditure, propagates balances, and advances schedule.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {ObjectId|string} params.id
 * @param {Object} params.data
 * @param {boolean} params.canModify
 * @returns {Promise<{ msg: string, expenditure: Expenditure, bill: RecurringBill }>}
 */
const payRecurringBill = async ({ userId, id, data = {}, canModify, onBeforeCommit = null }) => {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  // Snapshot expected cycle before entering retryable transaction so concurrent
  // double-clicks cannot roll forward into paying the next month on tx retry.
  const initialBill = await RecurringBill.findOne({ _id: id, user: userId, deletedAt: null })
    .select('nextDueDate')
    .lean();
  if (!initialBill) {
    throw new NotFoundError('Recurring bill not found');
  }
  const expectedNextDue = data.expectedNextDueDate ? new Date(data.expectedNextDueDate) : initialBill.nextDueDate;

  const paymentDate = data.paymentDate ? parseToMiddayUtc(data.paymentDate) : parseToMiddayUtc(new Date());

  const result = await executeInTransaction(async (session) => {
    const bill = await RecurringBill.findOne({ _id: id, user: userId, deletedAt: null }).session(session);
    if (!bill) {
      throw new NotFoundError('Recurring bill not found');
    }

    if (
      expectedNextDue &&
      bill.nextDueDate &&
      new Date(bill.nextDueDate).getTime() !== new Date(expectedNextDue).getTime()
    ) {
      throw new ConflictError('Recurring bill was already paid for this cycle');
    }

    const paymentMethod = data.paymentMethod || bill.paymentMethod || 'Bank';

    // Credit Card bridge path: creates a Due Purchase CardTransaction without deducting Bank/Cash/Prepaid
    if (paymentMethod === 'CreditCard') {
      const targetCardId = data.creditCardId || bill.creditCardId;
      if (!targetCardId) {
        throw new BadRequestError('A credit card must be linked to pay this recurring bill by Credit Card');
      }
      const card = await CreditCard.findOne({ _id: targetCardId, user: userId, deletedAt: null }).session(session);
      if (!card) {
        throw new NotFoundError('Linked credit card not found');
      }

      const cardTransaction = new CardTransaction({
        user: userId,
        card: card._id,
        description: `Recurring Bill: ${bill.name}`,
        category: bill.category || 'Other',
        amount: bill.amount,
        amountInPiastres: bill.amountInPiastres,
        date: paymentDate,
        type: 'Purchase',
        createExpenditure: true,
        status: 'Due',
        paidAmount: 0,
        paidAmountInPiastres: 0,
      });
      await cardTransaction.save({ session });
      const linkedExpenditure = await createExpenditureFromCardTransaction(
        cardTransaction,
        card,
        userId,
        session
      );

      const updatedBill = await RecurringBill.findOneAndUpdate(
        { _id: bill._id, user: userId, deletedAt: null, nextDueDate: expectedNextDue },
        {
          $set: {
            lastPaidDate: paymentDate,
            lastCardTransactionId: cardTransaction._id,
            lastExpenditureId: linkedExpenditure?._id || null,
            nextDueDate: advanceNextDueDate(bill.nextDueDate, bill.frequency, bill.dueDay),
          },
        },
        { session, returnDocument: 'after' }
      );

      if (!updatedBill) {
        throw new ConflictError('Recurring bill was already paid for this cycle');
      }

      const payload = { expenditure: linkedExpenditure || null, cardTransaction, bill: updatedBill };
      if (onBeforeCommit) {
        await onBeforeCommit(session, { msg: 'Bill bridged to credit card successfully', ...payload });
      }
      return payload;
    }

    const opKey = `log${paymentMethod}Op`;

    const expenditure = new Expenditure({
      user: userId,
      date: paymentDate,
      transactionValue: bill.amount,
      transactionValueInPiastres: bill.amountInPiastres,
      transactionType: 'W',
      autoGenerated: false,
      bridgeDirection: null,
      linkedRecurringBillId: bill._id,
      categories: [bill.category],
      description: `Bill Payment: ${bill.name}`,
      paymentMethod,
      [opKey]: '-',
      isRecurring: true,
    });

    const prevBalances = await calculatePreviousBalance(userId, expenditure.date, null, session);
    const deltas = calculateSignedDeltas(expenditure);

    const updatedRunningBalances = {
      bank: prevBalances.bank,
      cash: prevBalances.cash,
      prepaid: prevBalances.prepaid,
    };
    const updatedRunningBalancesInPiastres = {
      bank: prevBalances.bankInPiastres,
      cash: prevBalances.cashInPiastres,
      prepaid: prevBalances.prepaidInPiastres,
    };

    for (const { account, delta, deltaInPiastres } of deltas) {
      updatedRunningBalances[account] = (updatedRunningBalances[account] || 0) + delta;
      updatedRunningBalancesInPiastres[account] = (updatedRunningBalancesInPiastres[account] || 0) + deltaInPiastres;
    }

    expenditure.runningBalances = updatedRunningBalances;
    expenditure.runningBalancesInPiastres = updatedRunningBalancesInPiastres;
    expenditure.bank = updatedRunningBalances.bank;
    expenditure.bankInPiastres = updatedRunningBalancesInPiastres.bank;
    expenditure.cash = updatedRunningBalances.cash;
    expenditure.cashInPiastres = updatedRunningBalancesInPiastres.cash;
    expenditure.prepaid = updatedRunningBalances.prepaid;
    expenditure.prepaidInPiastres = updatedRunningBalancesInPiastres.prepaid;

    await applyAccountDeltas({
      userId,
      deltas,
      bankAccountId: expenditure.bankAccountId || null,
      session,
    });

    await expenditure.save({ session });
    await propagateBalanceChanges(userId, deltas, expenditure.date, expenditure._id, session);

    const updatedBill = await RecurringBill.findOneAndUpdate(
      { _id: bill._id, user: userId, deletedAt: null, nextDueDate: expectedNextDue },
      {
        $set: {
          lastPaidDate: expenditure.date,
          lastExpenditureId: expenditure._id,
          nextDueDate: advanceNextDueDate(bill.nextDueDate, bill.frequency, bill.dueDay),
        },
      },
      { session, new: true }
    );

    if (!updatedBill) {
      throw new ConflictError('Recurring bill was already paid for this cycle');
    }

    const payload = { expenditure, bill: updatedBill };
    if (onBeforeCommit) {
      await onBeforeCommit(session, { msg: 'Bill paid successfully', ...payload });
    }

    return payload;
  }, { userId });

  return {
    msg: result.cardTransaction ? 'Bill bridged to credit card successfully' : 'Bill paid successfully',
    expenditure: result.expenditure || null,
    cardTransaction: result.cardTransaction || null,
    bill: result.bill,
  };
};

/**
 * Daily cron step: automatically bridges due Credit Card RecurringBills with autoPay=true
 * into CardTransaction Purchases (idempotent per cycle via expectedNextDueDate).
 */
const runAutoPayCreditCardBills = async (asOfDate = new Date()) => {
  const cutoff = new Date(asOfDate);
  const dueBills = await RecurringBill.find({
    isActive: true,
    deletedAt: null,
    paymentMethod: 'CreditCard',
    autoPay: true,
    creditCardId: { $ne: null },
    nextDueDate: { $lte: cutoff },
  })
    .select('_id user nextDueDate')
    .lean();

  let processedCount = 0;
  const errors = [];

  for (const bill of dueBills) {
    try {
      await payRecurringBill({
        userId: bill.user,
        id: bill._id,
        data: {
          paymentDate: bill.nextDueDate,
          expectedNextDueDate: bill.nextDueDate,
        },
        canModify: true,
      });
      processedCount += 1;
    } catch (err) {
      errors.push({ billId: String(bill._id), message: err.message });
      logger.warn(
        { module: 'ledgerService', billId: String(bill._id), err: err.message },
        'Auto-pay recurring credit card bill failed'
      );
    }
  }

  return { processedCount, errors };
};

/**
 * Retrieves soft-deleted expenditures excluding bridge records.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {number} [params.page=1]
 * @param {number} [params.limit=25]
 * @returns {Promise<{ data: Array, total: number, page: number, totalPages: number }>}
 */
const getDeletedExpenditures = async ({ userId, page = 1, limit = 25 }) => {
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.max(1, Math.min(100, parseInt(limit, 10) || 25));
  const skip = (parsedPage - 1) * parsedLimit;

  const query = {
    user: userId,
    deletedAt: { $ne: null },
    autoGenerated: { $ne: true },
    bridgeDirection: null,
    linkedPaycheckId: null,
    linkedTradeId: null,
    linkedGoldId: null,
    linkedCertificateId: null,
    linkedCurrencyId: null,
    linkedMfTradeId: null,
  };

  const total = await Expenditure.countDocuments(query);
  const expenditures = await Expenditure.find(query)
    .sort({ deletedAt: -1, _id: -1 })
    .skip(skip)
    .limit(parsedLimit);

  return {
    data: expenditures,
    total,
    page: parsedPage,
    totalPages: Math.ceil(total / parsedLimit),
  };
};

/**
 * Retrieves single expenditure by ID.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {ObjectId|string} params.id
 * @returns {Promise<Expenditure>}
 */
const getExpenditureById = async ({ userId, id }) => {
  const expenditure = await Expenditure.findOne({ _id: id, user: userId, deletedAt: null });
  if (!expenditure) {
    throw new NotFoundError('Expenditure not found');
  }
  return expenditure;
};

/**
 * Updates expenditure log and recalculates propagated balances.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {ObjectId|string} params.id
 * @param {Object} params.data
 * @param {string} [params.userRole='viewer']
 * @param {boolean} params.canModify
 * @returns {Promise<Expenditure>}
 */
const updateExpenditure = async ({ userId, id, data, userRole = 'viewer', canModify }) => {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const existingExpenditure = await Expenditure.findOne({ _id: id, user: userId, deletedAt: null });
  if (!existingExpenditure) {
    throw new NotFoundError('Expenditure not found');
  }

  // AUD2-FUNC-004: Block direct user edits to auto-generated bridge expenditures
  if (isBridgeRecord(existingExpenditure)) {
    throw new BadRequestError(
      'Cannot edit auto-generated bridge transactions directly. Please update the source record (paycheck, trade, gold, certificate, currency, or mutual fund).'
    );
  }

  // AUD2-FUNC-022 + Audit v3 R5-2: Reject self-transfers when effective endpoints match
  const effectiveFrom = data.fromAccount !== undefined ? data.fromAccount : existingExpenditure.fromAccount;
  const effectiveTo = data.toAccount !== undefined ? data.toAccount : existingExpenditure.toAccount;
  const effectiveBankAccountId =
    data.bankAccountId !== undefined ? data.bankAccountId : existingExpenditure.bankAccountId;
  const effectiveToBankAccountId =
    data.toBankAccountId !== undefined ? data.toBankAccountId : existingExpenditure.toBankAccountId;
  assertNotSelfTransfer({
    fromAccount: effectiveFrom,
    toAccount: effectiveTo,
    bankAccountId: effectiveBankAccountId,
    toBankAccountId: effectiveToBankAccountId,
  });

  return executeInTransaction(async (session) => {
    // 1. Revert previous transaction deltas on BankAccount & future records
    const oldBankAccountId = existingExpenditure.bankAccountId || null;
    const oldToBankAccountId = existingExpenditure.toBankAccountId || null;
    const oldIsTransfer = Boolean(existingExpenditure.fromAccount && existingExpenditure.toAccount);
    const oldDeltas = calculateSignedDeltas(existingExpenditure);
    const revertedOldDeltas = oldDeltas.map(({ account, delta, deltaInPiastres, leg }) => ({
      account,
      delta: -delta,
      deltaInPiastres: -deltaInPiastres,
      ...(leg ? { leg } : {}),
    }));
    await applyAccountDeltas({
      userId: existingExpenditure.user,
      deltas: revertedOldDeltas,
      bankAccountId: oldBankAccountId,
      toBankAccountId: oldToBankAccountId,
      isTransfer: oldIsTransfer,
      isReversal: true,
      session,
    });
    await propagateBalanceChanges(
      existingExpenditure.user,
      revertedOldDeltas,
      existingExpenditure.date,
      existingExpenditure._id,
      session
    );

    // 2. Prepare updated fields
    const targetDate = data.date !== undefined ? new Date(data.date) : existingExpenditure.date;
    const newCurrency = (data.currency !== undefined ? data.currency : (existingExpenditure.currency || 'EGP')).trim().toUpperCase();
    const currencyChanged = newCurrency !== (existingExpenditure.currency || 'EGP');
    const dateChanged = targetDate.getTime() !== existingExpenditure.date.getTime();

    let finalExchangeRate = existingExpenditure.exchangeRateSnapshot || 1;
    let finalForeignAmount = existingExpenditure.foreignAmount;
    let targetValue;

    if (newCurrency !== 'EGP') {
      const mustReResolve = currencyChanged || dateChanged || (userRole === 'admin' && data.exchangeRateSnapshot !== undefined);
      if (mustReResolve) {
        const rateInfo = await resolveExchangeRate(
          newCurrency,
          targetDate,
          data.exchangeRateSnapshot,
          userRole
        );
        finalExchangeRate = rateInfo.rate;
      }
      if (data.foreignAmount !== undefined) {
        finalForeignAmount = data.foreignAmount;
      }

      if (userRole === 'admin' && data.transactionValue !== undefined) {
        targetValue = data.transactionValue;
      } else {
        targetValue = Number((finalForeignAmount * finalExchangeRate).toFixed(2));
      }
      existingExpenditure.currency = newCurrency;
      existingExpenditure.foreignAmount = finalForeignAmount;
      existingExpenditure.exchangeRateSnapshot = finalExchangeRate;
    } else {
      existingExpenditure.currency = 'EGP';
      existingExpenditure.foreignAmount = null;
      existingExpenditure.exchangeRateSnapshot = 1;
      targetValue = data.transactionValue !== undefined ? data.transactionValue : existingExpenditure.transactionValue;
    }

    const targetType = data.transactionType !== undefined ? data.transactionType : existingExpenditure.transactionType;
    const targetMethod = data.paymentMethod !== undefined ? data.paymentMethod : existingExpenditure.paymentMethod;

    if (data.categories !== undefined) existingExpenditure.categories = data.categories;
    if (data.description !== undefined) existingExpenditure.description = data.description;
    if (data.logBankOp !== undefined) existingExpenditure.logBankOp = data.logBankOp;
    if (data.logCashOp !== undefined) existingExpenditure.logCashOp = data.logCashOp;
    if (data.logPrepaidOp !== undefined) existingExpenditure.logPrepaidOp = data.logPrepaidOp;
    if (data.fromAccount !== undefined) existingExpenditure.fromAccount = data.fromAccount;
    if (data.toAccount !== undefined) existingExpenditure.toAccount = data.toAccount;
    if (data.bankAccountId !== undefined) existingExpenditure.bankAccountId = data.bankAccountId;
    if (data.toBankAccountId !== undefined) existingExpenditure.toBankAccountId = data.toBankAccountId;
    if (data.isRecurring !== undefined) existingExpenditure.isRecurring = data.isRecurring;
    if (data.recurringId !== undefined) existingExpenditure.recurringId = data.recurringId;

    if (data.splits !== undefined) {
      if (data.splits && data.splits.length > 0) {
        const splitValidation = validateSplits(targetValue, data.splits);
        if (!splitValidation.isValid) {
          throw new BadRequestError(splitValidation.error);
        }
        existingExpenditure.splits = data.splits;
        if (data.categories === undefined) {
          existingExpenditure.categories = Array.from(new Set(data.splits.map((s) => s.category)));
        }
      } else {
        existingExpenditure.splits = [];
      }
    } else if (Array.isArray(existingExpenditure.splits) && existingExpenditure.splits.length > 0) {
      // AUD2-FUNC-019: Re-validate existing splits when transactionValue changes without passing data.splits
      const splitValidation = validateSplits(targetValue, existingExpenditure.splits);
      if (!splitValidation.isValid) {
        throw new BadRequestError(splitValidation.error);
      }
    }

    existingExpenditure.date = targetDate;
    existingExpenditure.transactionValue = targetValue;
    existingExpenditure.transactionValueInPiastres = toPiastres(targetValue);
    existingExpenditure.transactionType = targetType;
    existingExpenditure.paymentMethod = targetMethod;

    // 3. Compute baseline balance before new target date & tiebreaker ID
    const prevBalances = await calculatePreviousBalance(
      existingExpenditure.user,
      targetDate,
      existingExpenditure._id,
      session
    );

    // 4. Calculate new deltas and update runningBalances
    const newDeltas = calculateSignedDeltas(existingExpenditure);
    const newRunningBalances = {
      bank: prevBalances.bank,
      cash: prevBalances.cash,
      prepaid: prevBalances.prepaid,
    };
    const newRunningBalancesInPiastres = {
      bank: prevBalances.bankInPiastres,
      cash: prevBalances.cashInPiastres,
      prepaid: prevBalances.prepaidInPiastres,
    };

    for (const { account, delta, deltaInPiastres } of newDeltas) {
      newRunningBalances[account] = (newRunningBalances[account] || 0) + delta;
      newRunningBalancesInPiastres[account] = (newRunningBalancesInPiastres[account] || 0) + deltaInPiastres;
    }

    existingExpenditure.runningBalances = newRunningBalances;
    existingExpenditure.runningBalancesInPiastres = newRunningBalancesInPiastres;
    existingExpenditure.bank = newRunningBalances.bank;
    existingExpenditure.bankInPiastres = newRunningBalancesInPiastres.bank;
    existingExpenditure.cash = newRunningBalances.cash;
    existingExpenditure.cashInPiastres = newRunningBalancesInPiastres.cash;
    existingExpenditure.prepaid = newRunningBalances.prepaid;
    existingExpenditure.prepaidInPiastres = newRunningBalancesInPiastres.prepaid;

    await applyAccountDeltas({
      userId: existingExpenditure.user,
      deltas: newDeltas,
      bankAccountId: existingExpenditure.bankAccountId || null,
      toBankAccountId: existingExpenditure.toBankAccountId || null,
      isTransfer: Boolean(existingExpenditure.fromAccount && existingExpenditure.toAccount),
      session,
    });

    await existingExpenditure.save(session ? { session } : undefined);

    // 5. Propagate new deltas to future records
    await propagateBalanceChanges(
      existingExpenditure.user,
      newDeltas,
      targetDate,
      existingExpenditure._id,
      session
    );

    return existingExpenditure;
  }, { userId });
};

/**
 * Soft deletes an expenditure and reverts propagated balances.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {ObjectId|string} params.id
 * @param {boolean} params.canModify
 * @returns {Promise<{ msg: string }>}
 */
const deleteExpenditure = async ({ userId, id, canModify }) => {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const expenditure = await Expenditure.findOne({ _id: id, user: userId, deletedAt: null });
  if (!expenditure) {
    throw new NotFoundError('Expenditure not found');
  }

  if (isBridgeRecord(expenditure)) {
    throw new BadRequestError(
      'Cannot delete auto-generated settlement transactions directly. Please manage or delete the source record (paycheck, gold holding, or certificate).'
    );
  }

  await executeInTransaction(async (session) => {
    const deltas = calculateSignedDeltas(expenditure);
    const revertedDeltas = deltas.map(({ account, delta, deltaInPiastres, leg }) => ({
      account,
      delta: -delta,
      deltaInPiastres: -deltaInPiastres,
      ...(leg ? { leg } : {}),
    }));

    await applyAccountDeltas({
      userId: expenditure.user,
      deltas: revertedDeltas,
      bankAccountId: expenditure.bankAccountId || null,
      toBankAccountId: expenditure.toBankAccountId || null,
      isTransfer: Boolean(expenditure.fromAccount && expenditure.toAccount),
      isReversal: true,
      session,
    });

    await propagateBalanceChanges(
      expenditure.user,
      revertedDeltas,
      expenditure.date,
      expenditure._id,
      session
    );

    await expenditure.softDelete(session);
  }, { userId });

  return { msg: 'Expenditure deleted' };
};

/**
 * Restores a soft-deleted expenditure and re-applies balances.
 * @param {Object} params
 * @param {ObjectId|string} params.userId
 * @param {ObjectId|string} params.id
 * @param {boolean} params.canModify
 * @returns {Promise<{ msg: string, expenditure: Expenditure }>}
 */
const restoreExpenditure = async ({ userId, id, canModify }) => {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const expenditure = await Expenditure.findOne({ _id: id, user: userId, deletedAt: { $ne: null } });
  if (!expenditure) {
    throw new NotFoundError('Soft-deleted expenditure not found');
  }

  if (isBridgeRecord(expenditure)) {
    throw new BadRequestError(
      'Cannot restore auto-generated bridge transactions directly. Please restore or manage the source record (paycheck, gold holding, certificate, or trade).'
    );
  }

  await executeInTransaction(async (session) => {
    const deltas = calculateSignedDeltas(expenditure);

    // AUD2-FUNC-012: Recompute restored row's own running balances from preceding active row
    const prevBalances = await calculatePreviousBalance(
      expenditure.user,
      expenditure.date,
      expenditure._id,
      session
    );
    const updatedRunningBalancesInPiastres = {
      bank: prevBalances.bankInPiastres,
      cash: prevBalances.cashInPiastres,
      prepaid: prevBalances.prepaidInPiastres,
    };
    for (const { account, deltaInPiastres } of deltas) {
      updatedRunningBalancesInPiastres[account] =
        (updatedRunningBalancesInPiastres[account] || 0) + deltaInPiastres;
    }
    const updatedRunningBalances = {
      bank: fromPiastres(updatedRunningBalancesInPiastres.bank),
      cash: fromPiastres(updatedRunningBalancesInPiastres.cash),
      prepaid: fromPiastres(updatedRunningBalancesInPiastres.prepaid),
    };

    expenditure.runningBalances = updatedRunningBalances;
    expenditure.runningBalancesInPiastres = updatedRunningBalancesInPiastres;
    expenditure.bank = updatedRunningBalances.bank;
    expenditure.cash = updatedRunningBalances.cash;
    expenditure.prepaid = updatedRunningBalances.prepaid;
    expenditure.bankInPiastres = updatedRunningBalancesInPiastres.bank;
    expenditure.cashInPiastres = updatedRunningBalancesInPiastres.cash;
    expenditure.prepaidInPiastres = updatedRunningBalancesInPiastres.prepaid;

    await applyAccountDeltas({
      userId: expenditure.user,
      deltas,
      bankAccountId: expenditure.bankAccountId || null,
      toBankAccountId: expenditure.toBankAccountId || null,
      isTransfer: Boolean(expenditure.fromAccount && expenditure.toAccount),
      session,
    });

    await expenditure.restore(session);

    await propagateBalanceChanges(
      expenditure.user,
      deltas,
      expenditure.date,
      expenditure._id,
      session
    );
  }, { userId });

  return { msg: 'Expenditure restored successfully', expenditure };
};

module.exports = {
  getRecurringTemplate,
  getAllExpenditures,
  getLatestBalances,
  listExpenditures,
  createExpenditure,
  bulkUpdateCategory,
  bulkDeleteExpenditures,
  getUpcomingBills,
  listRecurringBills,
  createRecurringBill,
  getRecurringBillById,
  updateRecurringBill,
  deleteRecurringBill,
  payRecurringBill,
  runAutoPayCreditCardBills,
  getDeletedExpenditures,
  getExpenditureById,
  updateExpenditure,
  deleteExpenditure,
  restoreExpenditure,
};

