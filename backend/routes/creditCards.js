// backend/routes/creditCards.js
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const idempotency = require('../middleware/idempotency');
const asyncHandler = require('../utils/asyncHandler');
const { NotFoundError, ForbiddenError, BadRequestError } = require('../utils/errors');
const CreditCard = require('../models/CreditCard');
const CardTransaction = require('../models/CardTransaction');
const CardPayment = require('../models/CardPayment');
const Expenditure = require('../models/Expenditure');
const { resolveExchangeRate } = require('../utils/exchangeRateResolver');
const {
  createCardSchema,
  updateCardSchema,
  createTransactionSchema,
  updateTransactionSchema,
  createPaymentSchema,
  updatePaymentSchema,
  payInFullSchema,
  partialPaymentSchema,
  cardIdParamsSchema,
  statementCyclesQuerySchema,
  reconcileSchema,
  paramsSchema,
} = require('../validationSchemas/creditCardSchemas');
const { getValidated, clampListLimit } = require('../utils/requestHelpers');
const { toPiastres, fromPiastres } = require('../utils/currencyUtils');
const {
  createExpenditureFromCardTransaction,
  createExpenditureFromCardPayment,
  unlinkExpenditure,
} = require('../utils/cardPaymentBridge');
const { getStatementPeriod, getStatementCycles } = require('../utils/statementCycle');
const { checkPortfolioUtilization } = require('../utils/utilizationMonitor');
const { reconcileCycle } = require('../utils/reconciliationEngine');
const { executeInTransaction, withSession } = require('../utils/ledgerHelpers');
const { assertUniqueLast4ForUser } = require('../utils/last4Guard');
const {
  getCardCycleBoundary,
  needsCycleReset,
  getTxPiastres,
  applyAllocationToTransaction,
  reversePaymentAllocations,
  allocatePaymentFifo,
  restorePaymentAllocations,
  updateCardPayment,
  computeCardSummary,
  computeAllCardSummaries,
} = require('../services/creditCardService');

// =============================================
// --- Credit Card Management (The Cards Themselves) ---
// =============================================
router.post('/cards', auth, validate({ body: createCardSchema }), asyncHandler(async (req, res) => { 
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const validatedBody = getValidated(req, 'body');
  await assertUniqueLast4ForUser({
    userId: req.effectiveUserId,
    last4: validatedBody.last4,
    excludeModel: 'CreditCard',
  });
  const newCard = new CreditCard({
    ...validatedBody,
    user: req.effectiveUserId,
    limitInPiastres: toPiastres(validatedBody.limit),
  });
  await newCard.save();
  res.status(201).json(newCard);
}));

router.get('/cards', auth, asyncHandler(async (req, res) => { 
  const cards = await CreditCard.find({ user: req.effectiveUserId, deletedAt: null }).sort({ createdAt: -1 });
  res.json(cards);
}));

router.put('/cards/:id', auth, validate({ params: paramsSchema, body: updateCardSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');
  const validatedBody = getValidated(req, 'body');

  const updateData = { ...validatedBody };
  if (validatedBody.last4 !== undefined) {
    await assertUniqueLast4ForUser({
      userId: req.effectiveUserId,
      last4: validatedBody.last4,
      excludeModel: 'CreditCard',
      excludeId: id,
    });
  }
  if (validatedBody.limit !== undefined) {
    updateData.limitInPiastres = toPiastres(validatedBody.limit);
  }

  const card = await CreditCard.findOneAndUpdate(
    { _id: id, user: req.effectiveUserId, deletedAt: null },
    { $set: updateData },
    { new: true, runValidators: true }
  );
  if (!card) throw new NotFoundError('Card not found');
  res.json(card);
}));

router.delete('/cards/:id', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');

  // AUD2-DB-009: Atomically cascade soft-delete + expenditure unlink to child transactions and payments
  await executeInTransaction(async (session) => {
    const card = await withSession(CreditCard.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null }), session);
    if (!card) throw new NotFoundError('Card not found');

    const childTransactions = await withSession(
      CardTransaction.find({ card: card._id, user: req.effectiveUserId, deletedAt: null }),
      session
    );
    if (Array.isArray(childTransactions)) {
      for (const tx of childTransactions) {
        await unlinkExpenditure(tx, req.effectiveUserId, session);
        await tx.softDelete(session);
      }
    }

    const childPayments = await withSession(
      CardPayment.find({ card: card._id, user: req.effectiveUserId, deletedAt: null }),
      session
    );
    if (Array.isArray(childPayments)) {
      for (const p of childPayments) {
        await unlinkExpenditure(p, req.effectiveUserId, session);
        await p.softDelete(session);
      }
    }

    await card.softDelete(session);
  }, { userId: req.effectiveUserId });

  res.json({ msg: 'Credit Card deleted successfully' });
}));

router.post('/cards/:id/restore', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');
  const card = await CreditCard.findOne({ _id: id, user: req.effectiveUserId, deletedAt: { $ne: null } });
  if (!card) throw new NotFoundError('Soft-deleted card not found');
  await card.restore();
  res.json({ msg: 'Credit Card restored successfully', card });
}));

// =============================================
// --- Card Transaction Management ---
// =============================================
router.post('/transactions', auth, validate({ body: createTransactionSchema }), idempotency, asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const validatedBody = getValidated(req, 'body');

  const card = await CreditCard.findOne({ _id: validatedBody.card, user: req.effectiveUserId, deletedAt: null });
  if (!card) {
    throw new NotFoundError('Card not found');
  }

  const userRole = req.user?.role || 'viewer';
  const currency = (validatedBody.currency || 'EGP').trim().toUpperCase();
  let finalAmount, finalCurrency, finalForeignAmount, finalRate;

  if (currency === 'EGP') {
    finalAmount = validatedBody.amount;
    finalCurrency = 'EGP';
    finalForeignAmount = null;
    finalRate = 1;
  } else if (userRole === 'admin') {
    if (validatedBody.exchangeRateSnapshot && Number(validatedBody.exchangeRateSnapshot) > 0) {
      finalRate = Number(validatedBody.exchangeRateSnapshot);
    } else {
      const rateInfo = await resolveExchangeRate(currency, validatedBody.date, null, userRole);
      finalRate = rateInfo.rate;
    }
    finalAmount = validatedBody.amount !== undefined ? validatedBody.amount : Number((validatedBody.foreignAmount * finalRate).toFixed(2));
    finalCurrency = currency;
    finalForeignAmount = validatedBody.foreignAmount;
  } else {
    const rateInfo = await resolveExchangeRate(currency, validatedBody.date, null, userRole);
    finalRate = rateInfo.rate;
    finalCurrency = currency;
    finalForeignAmount = validatedBody.foreignAmount;
    finalAmount = Number((finalForeignAmount * finalRate).toFixed(2));
  }

  const transactionData = {
    ...validatedBody,
    user: req.effectiveUserId,
    amount: finalAmount,
    amountInPiastres: toPiastres(finalAmount),
    currency: finalCurrency,
    foreignAmount: finalForeignAmount,
    exchangeRateSnapshot: finalRate,
    paidAmountInPiastres: toPiastres(validatedBody.paidAmount || 0),
  };

  if (validatedBody.installmentDetails) {
    const months = validatedBody.installmentDetails.months;
    const monthlyPrincipal = validatedBody.installmentDetails.monthlyPrincipal !== undefined
      ? validatedBody.installmentDetails.monthlyPrincipal
      : (months ? finalAmount / months : 0);
    transactionData.installmentDetails = {
      ...validatedBody.installmentDetails,
      monthlyPrincipal,
      monthlyPrincipalInPiastres: toPiastres(monthlyPrincipal),
    };
  }

  const newTransaction = await executeInTransaction(async (session) => {
    const doc = new CardTransaction(transactionData);
    await doc.save({ session });
    await createExpenditureFromCardTransaction(doc, card, req.effectiveUserId, session);
    if (res.locals.completeIdempotency) {
      await res.locals.completeIdempotency(session, 201, doc);
    }
    return doc;
  }, { userId: req.effectiveUserId });
  res.status(201).json(newTransaction);
}));

router.get('/transactions/:cardId', auth, validate({ params: cardIdParamsSchema }), asyncHandler(async (req, res) => {
  const { cardId } = getValidated(req, 'params');

  const card = await CreditCard.findOne({ _id: cardId, user: req.effectiveUserId, deletedAt: null });
  if (!card) {
    throw new NotFoundError('Card not found');
  }

  const limit = clampListLimit(req.query.limit);
  const transactions = await CardTransaction.find({ card: cardId, deletedAt: null })
    .sort({ date: -1 })
    .limit(limit)
    .lean();
  res.json(transactions);
}));

router.put('/transactions/:id', auth, validate({ params: paramsSchema, body: updateTransactionSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');
  const validatedBody = getValidated(req, 'body');

  const existingTransaction = await CardTransaction.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null });
  if (!existingTransaction) throw new NotFoundError('Transaction not found');

  const userRole = req.user?.role || 'viewer';
  const targetDate = validatedBody.date !== undefined ? new Date(validatedBody.date) : existingTransaction.date;
  const newCurrency = (validatedBody.currency !== undefined ? validatedBody.currency : (existingTransaction.currency || 'EGP')).trim().toUpperCase();
  const currencyChanged = newCurrency !== (existingTransaction.currency || 'EGP');
  const dateChanged = targetDate.getTime() !== new Date(existingTransaction.date).getTime();

  let finalExchangeRate = existingTransaction.exchangeRateSnapshot || 1;
  let finalForeignAmount = existingTransaction.foreignAmount;
  let finalAmount;

  if (newCurrency !== 'EGP') {
    const mustReResolve = currencyChanged || dateChanged || (userRole === 'admin' && validatedBody.exchangeRateSnapshot !== undefined);
    if (mustReResolve) {
      const rateInfo = await resolveExchangeRate(
        newCurrency,
        targetDate,
        validatedBody.exchangeRateSnapshot,
        userRole
      );
      finalExchangeRate = rateInfo.rate;
    }
    if (validatedBody.foreignAmount !== undefined) {
      finalForeignAmount = validatedBody.foreignAmount;
    }

    if (userRole === 'admin' && validatedBody.amount !== undefined) {
      finalAmount = validatedBody.amount;
    } else {
      finalAmount = Number((finalForeignAmount * finalExchangeRate).toFixed(2));
    }
  } else {
    finalExchangeRate = 1;
    finalForeignAmount = null;
    finalAmount = validatedBody.amount !== undefined ? validatedBody.amount : existingTransaction.amount;
  }

  const updateData = {
    ...validatedBody,
    currency: newCurrency,
    foreignAmount: finalForeignAmount,
    exchangeRateSnapshot: finalExchangeRate,
    amount: finalAmount,
    amountInPiastres: toPiastres(finalAmount),
  };

  if (validatedBody.paidAmount !== undefined) {
    updateData.paidAmountInPiastres = toPiastres(validatedBody.paidAmount);
  }

  if (validatedBody.installmentDetails) {
    const months = validatedBody.installmentDetails.months !== undefined ? validatedBody.installmentDetails.months : existingTransaction.installmentDetails?.months;
    const monthlyPrincipal = validatedBody.installmentDetails.monthlyPrincipal !== undefined
      ? validatedBody.installmentDetails.monthlyPrincipal
      : (months ? finalAmount / months : (existingTransaction.installmentDetails?.monthlyPrincipal || 0));
    updateData.installmentDetails = {
      ...(existingTransaction.installmentDetails ? existingTransaction.installmentDetails.toObject() : {}),
      ...validatedBody.installmentDetails,
      monthlyPrincipal,
      monthlyPrincipalInPiastres: toPiastres(monthlyPrincipal),
    };
  } else if (finalAmount !== existingTransaction.amount && existingTransaction.type === 'Installment' && existingTransaction.installmentDetails?.months) {
    const months = existingTransaction.installmentDetails.months;
    const monthlyPrincipal = finalAmount / months;
    updateData['installmentDetails.monthlyPrincipal'] = monthlyPrincipal;
    updateData['installmentDetails.monthlyPrincipalInPiastres'] = toPiastres(monthlyPrincipal);
  }

  const updatedTransaction = await executeInTransaction(async (session) => {
    const txDoc = await withSession(CardTransaction.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null }), session);
    if (!txDoc) {
      throw new NotFoundError('Transaction not found');
    }
    Object.assign(txDoc, updateData);
    await txDoc.save({ session });

    if (txDoc.linkedExpenditureId) {
      const expUpdates = {
        currency: newCurrency,
        foreignAmount: finalForeignAmount,
        exchangeRateSnapshot: finalExchangeRate,
        transactionValue: finalAmount,
        transactionValueInPiastres: toPiastres(finalAmount),
        date: targetDate,
      };
      if (validatedBody.description !== undefined) {
        expUpdates.description = validatedBody.description;
      }
      if (validatedBody.category !== undefined) {
        expUpdates.categories = [validatedBody.category];
      }
      await Expenditure.updateOne(
        { _id: txDoc.linkedExpenditureId, user: req.effectiveUserId },
        { $set: expUpdates },
        { session }
      );
    }
    return txDoc;
  }, { userId: req.effectiveUserId });

  res.json(updatedTransaction);
}));

router.delete('/transactions/:id', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');

  await executeInTransaction(async (session) => {
    const transaction = await withSession(CardTransaction.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null }), session);
    if (!transaction) throw new NotFoundError('Transaction not found');

    await unlinkExpenditure(transaction, req.effectiveUserId, session);
    await transaction.softDelete(session);
  }, { userId: req.effectiveUserId });

  res.json({ msg: 'Transaction deleted successfully' });
}));

router.post('/transactions/:id/restore', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');

  // AUD2-DB-009: Verify active parent card, restore transaction, and re-link expenditure atomically
  const transaction = await executeInTransaction(async (session) => {
    const tx = await withSession(
      CardTransaction.findOne({ _id: id, user: req.effectiveUserId, deletedAt: { $ne: null } }),
      session
    );
    if (!tx) throw new NotFoundError('Soft-deleted transaction not found');

    const card = await withSession(
      CreditCard.findOne({ _id: tx.card, user: req.effectiveUserId, deletedAt: null }),
      session
    );
    if (!card) {
      throw new BadRequestError('Cannot restore transaction because its parent credit card is deleted');
    }

    tx.linkedExpenditureId = null;
    await tx.restore(session);

    if (tx.createExpenditure !== false) {
      await createExpenditureFromCardTransaction(tx, card, req.effectiveUserId, session);
    }

    return tx;
  }, { userId: req.effectiveUserId });

  res.json({ msg: 'Transaction restored successfully', transaction });
}));

router.get('/transactions/due/:cardId', auth, validate({ params: cardIdParamsSchema }), asyncHandler(async (req, res) => {
  const { cardId } = getValidated(req, 'params');
  const userId = req.effectiveUserId;

  const card = await CreditCard.findOne({ _id: cardId, user: userId, deletedAt: null });
  if (!card) {
    throw new NotFoundError('Card not found');
  }

  // AUD2-BE-002: Strictly read-only — compute cycle boundaries & stale-cycle resets purely in memory
  const { cycleStart } = getCardCycleBoundary(card);

  const duePurchases = await CardTransaction.find({
    card: cardId,
    user: userId,
    type: 'Purchase',
    status: { $in: ['Due', 'Partial'] },
    deletedAt: null,
  }).lean();

  const activeInstallments = await CardTransaction.find({
    card: cardId,
    user: userId,
    type: 'Installment',
    status: { $ne: 'Paid' },
    deletedAt: null,
  }).lean();

  const dueItems = [];

  duePurchases.forEach((p) => {
    const { totalInPiastres, paidInPiastres } = getTxPiastres(p);
    const remaining = fromPiastres(Math.max(0, totalInPiastres - paidInPiastres));
    if (remaining > 0) {
      dueItems.push({
        _id: p._id,
        description: p.description,
        amountDue: remaining,
        type: 'Purchase',
        date: p.date,
      });
    }
  });

  activeInstallments.forEach((i) => {
    const { totalInPiastres, paidInPiastres } = getTxPiastres(i);
    const monthlyPrincipalInPiastres =
      i.installmentDetails?.monthlyPrincipalInPiastres ||
      toPiastres(i.installmentDetails?.monthlyPrincipal || 0);
    const isStaleCycle = needsCycleReset(i, cycleStart);
    const cyclePaidInPiastres = isStaleCycle
      ? 0
      : (i.installmentDetails?.cyclePaidInPiastres || 0);
    const amountDueInPiastres = Math.max(0, monthlyPrincipalInPiastres - cyclePaidInPiastres);
    const remainingTotalInPiastres = Math.max(0, totalInPiastres - paidInPiastres);
    const effectiveDueInPiastres = Math.min(amountDueInPiastres, remainingTotalInPiastres);

    if (effectiveDueInPiastres > 0) {
      dueItems.push({
        _id: i._id,
        description: `${i.description} (Installment)`,
        amountDue: fromPiastres(effectiveDueInPiastres),
        monthlyPrincipal: fromPiastres(monthlyPrincipalInPiastres),
        cyclePaid: fromPiastres(cyclePaidInPiastres),
        remainingTotal: fromPiastres(remainingTotalInPiastres),
        type: 'Installment',
        date: i.date,
      });
    }
  });

  dueItems.sort((a, b) => new Date(a.date) - new Date(b.date));
  res.json(dueItems);
}));

// =============================================
// --- Payment Logging ---
// =============================================
router.post('/payments', auth, validate({ body: createPaymentSchema }), idempotency, asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const validatedBody = getValidated(req, 'body');

  const card = await CreditCard.findOne({ _id: validatedBody.card, user: req.effectiveUserId, deletedAt: null });
  if (!card) {
    throw new NotFoundError('Card not found');
  }

  // AUD2-FUNC-005: Allocate payment FIFO to CardTransactions and persist allocations atomically
  const newPayment = await executeInTransaction(async (session) => {
    const amountInPiastres = toPiastres(validatedBody.amount);
    const { cycleStart } = getCardCycleBoundary(card, validatedBody.date ? new Date(validatedBody.date) : new Date());
    const allocations = await allocatePaymentFifo(card, amountInPiastres, req.effectiveUserId, cycleStart, session);

    const doc = new CardPayment({
      ...validatedBody,
      user: req.effectiveUserId,
      amount: fromPiastres(amountInPiastres),
      amountInPiastres,
      allocations,
    });
    await doc.save({ session });
    await createExpenditureFromCardPayment(doc, card, req.effectiveUserId, session);
    if (res.locals.completeIdempotency) {
      await res.locals.completeIdempotency(session, 201, doc);
    }
    return doc;
  }, { userId: req.effectiveUserId });
  res.status(201).json(newPayment);
}));

router.get('/payments/:cardId', auth, validate({ params: cardIdParamsSchema }), asyncHandler(async (req, res) => {
  const { cardId } = getValidated(req, 'params');
  const card = await CreditCard.findOne({ _id: cardId, user: req.effectiveUserId, deletedAt: null });
  if (!card) {
    throw new NotFoundError('Card not found');
  }
  const limit = clampListLimit(req.query.limit);
  const payments = await CardPayment.find({ card: cardId, deletedAt: null })
    .sort({ date: -1 })
    .limit(limit)
    .lean();
  res.json(payments);
}));

router.put('/payments/:id', auth, validate({ params: paramsSchema, body: updatePaymentSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');
  const validatedBody = getValidated(req, 'body');

  // AUD2-FUNC-005: Atomically reverse old allocations, re-allocate, and sync linked Expenditure
  const payment = await executeInTransaction(async (session) => {
    return updateCardPayment({
      paymentId: id,
      userId: req.effectiveUserId,
      updateData: validatedBody,
      session,
    });
  }, { userId: req.effectiveUserId });

  res.json(payment);
}));

router.delete('/payments/:id', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');

  // AUD2-FUNC-005: Atomically reverse CardTransaction allocations and unlink Expenditure
  await executeInTransaction(async (session) => {
    const payment = await withSession(CardPayment.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null }), session);
    if (!payment) throw new NotFoundError('Payment log not found');

    await reversePaymentAllocations(payment, req.effectiveUserId, session);
    await unlinkExpenditure(payment, req.effectiveUserId, session);
    await payment.softDelete(session);
  }, { userId: req.effectiveUserId });

  res.json({ msg: 'Payment log deleted successfully' });
}));

router.post('/payments/:id/restore', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');

  // AUD2-DB-009 & AUD2-FUNC-005: Restore payment, re-apply saved allocations, and re-link Expenditure
  const payment = await executeInTransaction(async (session) => {
    const doc = await withSession(
      CardPayment.findOne({ _id: id, user: req.effectiveUserId, deletedAt: { $ne: null } }),
      session
    );
    if (!doc) throw new NotFoundError('Soft-deleted payment not found');

    const card = await withSession(
      CreditCard.findOne({ _id: doc.card, user: req.effectiveUserId, deletedAt: null }),
      session
    );
    if (!card) {
      throw new BadRequestError('Cannot restore payment because its parent credit card is deleted');
    }

    doc.linkedExpenditureId = null;
    await doc.restore(session);

    const { cycleStart } = getCardCycleBoundary(card, doc.date || new Date());
    await restorePaymentAllocations(doc, card, req.effectiveUserId, cycleStart, session);
    await doc.save({ session });

    if (doc.createExpenditure !== false) {
      await createExpenditureFromCardPayment(doc, card, req.effectiveUserId, session);
    }

    return doc;
  }, { userId: req.effectiveUserId });

  res.json({ msg: 'Payment restored successfully', payment });
}));

router.post('/payments/full', auth, validate({ body: payInFullSchema }), idempotency, asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { transactionId, paymentSource, createExpenditure } = getValidated(req, 'body');

  const payment = await executeInTransaction(async (session) => {
    const transaction = await withSession(CardTransaction.findOne({ _id: transactionId, user: req.effectiveUserId, deletedAt: null }), session);
    if (!transaction) {
      throw new NotFoundError('Transaction not found');
    }

    const card = await withSession(CreditCard.findOne({ _id: transaction.card, user: req.effectiveUserId, deletedAt: null }), session);
    if (!card) throw new NotFoundError('Card not found');

    const { cycleStart } = getCardCycleBoundary(card);
    const { totalInPiastres, paidInPiastres } = getTxPiastres(transaction);
    const remainingTotalInPiastres = Math.max(0, totalInPiastres - paidInPiastres);
    let paymentInPiastres = 0;

    if (transaction.type === 'Purchase') {
      paymentInPiastres = remainingTotalInPiastres;
    } else if (transaction.type === 'Installment') {
      const monthlyInPiastres =
        transaction.installmentDetails?.monthlyPrincipalInPiastres ||
        toPiastres(transaction.installmentDetails?.monthlyPrincipal || 0);
      const effectiveCyclePaid = needsCycleReset(transaction, cycleStart)
        ? 0
        : (transaction.installmentDetails?.cyclePaidInPiastres || 0);
      const cycleDueInPiastres = Math.max(0, monthlyInPiastres - effectiveCyclePaid);
      paymentInPiastres = Math.min(cycleDueInPiastres, remainingTotalInPiastres);
    }

    if (paymentInPiastres <= 0) {
      throw new BadRequestError('No payment needed or transaction already paid');
    }

    const applied = await applyAllocationToTransaction(transaction, paymentInPiastres, cycleStart, session);
    const paymentDoc = new CardPayment({
      user: req.effectiveUserId,
      card: transaction.card,
      amount: fromPiastres(paymentInPiastres),
      amountInPiastres: paymentInPiastres,
      date: new Date(),
      paymentSource: paymentSource || 'Bank',
      createExpenditure: createExpenditure !== false,
      allocations: applied ? [applied] : [],
    });
    await paymentDoc.save({ session });

    await createExpenditureFromCardPayment(paymentDoc, card, req.effectiveUserId, session);
    if (res.locals.completeIdempotency) {
      await res.locals.completeIdempotency(session, 200, { msg: 'Transaction marked as paid for current cycle.', payment: paymentDoc });
    }
    return paymentDoc;
  }, { userId: req.effectiveUserId });

  res.json({ msg: 'Transaction marked as paid for current cycle.', payment });
}));

router.post('/payments/partial', auth, validate({ body: partialPaymentSchema }), idempotency, asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { transactionId, amount, paymentSource, createExpenditure } = getValidated(req, 'body');
  const paymentInPiastres = toPiastres(amount);

  const payment = await executeInTransaction(async (session) => {
    const transaction = await withSession(CardTransaction.findOne({ _id: transactionId, user: req.effectiveUserId, deletedAt: null }), session);
    if (!transaction) {
      throw new NotFoundError('Transaction not found');
    }

    const card = await withSession(CreditCard.findOne({ _id: transaction.card, user: req.effectiveUserId, deletedAt: null }), session);
    if (!card) throw new NotFoundError('Card not found');

    // AUD2-FUNC-005 & AUD2-TX-008: Reject overpayments in integer piastres before debiting Bank
    const { totalInPiastres, paidInPiastres } = getTxPiastres(transaction);
    const remainingInPiastres = Math.max(0, totalInPiastres - paidInPiastres);
    if (paymentInPiastres <= 0) {
      throw new BadRequestError('Payment amount must be positive');
    }
    if (paymentInPiastres > remainingInPiastres) {
      throw new BadRequestError(
        `Payment amount (${fromPiastres(paymentInPiastres)} EGP) exceeds remaining unpaid transaction balance (${fromPiastres(remainingInPiastres)} EGP)`
      );
    }

    const { cycleStart } = getCardCycleBoundary(card);
    const applied = await applyAllocationToTransaction(transaction, paymentInPiastres, cycleStart, session);

    const paymentDoc = new CardPayment({
      user: req.effectiveUserId,
      card: transaction.card,
      amount: fromPiastres(paymentInPiastres),
      amountInPiastres: paymentInPiastres,
      date: new Date(),
      paymentSource: paymentSource || 'Bank',
      createExpenditure: createExpenditure !== false,
      allocations: applied ? [applied] : [],
    });
    await paymentDoc.save({ session });

    await createExpenditureFromCardPayment(paymentDoc, card, req.effectiveUserId, session);
    if (res.locals.completeIdempotency) {
      await res.locals.completeIdempotency(session, 200, { msg: 'Partial payment logged successfully.', payment: paymentDoc });
    }
    return paymentDoc;
  }, { userId: req.effectiveUserId });

  res.json({ msg: 'Partial payment logged successfully.', payment });
}));

// =============================================
// --- Summary Routes ---
// =============================================
router.get('/summary/:cardId', auth, validate({ params: cardIdParamsSchema }), asyncHandler(async (req, res) => {
  const { cardId: rawCardId } = getValidated(req, 'params');
  const cardId = new mongoose.Types.ObjectId(rawCardId);
  const userId = new mongoose.Types.ObjectId(req.effectiveUserId);

  const card = await CreditCard.findOne({ _id: cardId, user: userId, deletedAt: null }).lean();
  if (!card) throw new NotFoundError('Card not found');

  const summary = await computeCardSummary(card, userId);
  res.json(summary);
}));

router.get('/overall-summary', auth, asyncHandler(async (req, res) => {
  const userId = new mongoose.Types.ObjectId(req.effectiveUserId);
  const cards = await CreditCard.find({ user: userId, deletedAt: null }).lean();
  if (cards.length === 0) {
    return res.json({
      totalLimit: 0,
      totalOutstanding: 0,
      totalAvailable: 0,
      totalDueThisMonth: 0,
    });
  }

  const now = new Date();
  const summaries = await computeAllCardSummaries(cards, userId, now);

  const totalLimit = Number(cards.reduce((sum, card) => sum + (card.limit || 0), 0).toFixed(2));
  const totalOutstanding = Number(summaries.reduce((sum, s) => sum + s.outstandingBalance, 0).toFixed(2));
  const totalAvailable = Number((totalLimit - totalOutstanding).toFixed(2));
  const totalDueThisMonth = Number(summaries.reduce((sum, s) => sum + s.amountDueThisMonth, 0).toFixed(2));

  res.json({
    totalLimit,
    totalOutstanding,
    totalAvailable,
    totalDueThisMonth,
  });
}));

// =============================================
// --- Phase 8: Statement Cycle Visualization ---
// =============================================
router.get('/statement-cycles/:cardId', auth, validate({ params: cardIdParamsSchema, query: statementCyclesQuerySchema }), asyncHandler(async (req, res) => {
  const { cardId } = getValidated(req, 'params');
  const { months } = getValidated(req, 'query');
  const card = await CreditCard.findOne({ _id: cardId, user: req.effectiveUserId, deletedAt: null }).lean();
  if (!card) {
    throw new NotFoundError('Card not found');
  }

  const cycles = getStatementCycles(card, { months });
  const currentPeriod = getStatementPeriod(card);

  const transactions = await CardTransaction.find({
    card: card._id,
    user: req.effectiveUserId,
    date: { $gte: currentPeriod.startDate, $lte: currentPeriod.endDate },
    deletedAt: null,
  }).sort({ date: 1 }).lean();

  const payments = await CardPayment.find({
    card: card._id,
    user: req.effectiveUserId,
    date: { $gte: currentPeriod.startDate, $lte: currentPeriod.endDate },
    deletedAt: null,
  }).sort({ date: 1 }).lean();

  const totalCharges = transactions.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0);
  const totalPayments = payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

  res.json({
    card,
    currentPeriod,
    cycles,
    currentCycleData: {
      totalCharges: Math.round(totalCharges * 100) / 100,
      totalPayments: Math.round(totalPayments * 100) / 100,
      netCycleChange: Math.round((totalCharges - totalPayments) * 100) / 100,
      transactions,
      payments,
    },
  });
}));

// =============================================
// --- Phase 8: Credit Utilization Alerts ---
// =============================================
router.get('/utilization', auth, asyncHandler(async (req, res) => {
  const userId = new mongoose.Types.ObjectId(req.effectiveUserId);
  const cards = await CreditCard.find({ user: userId, deletedAt: null }).lean();

  if (cards.length === 0) {
    return res.json({
      totalLimit: 0,
      totalBalance: 0,
      overallUtilization: 0,
      hasAlerts: false,
      cards: [],
    });
  }

  // Phase A2-4b (AUD2-DB-010): Single batched aggregation across all user cards instead of 2*N queries
  const cardIds = cards.map((c) => c._id);
  const aggBalances = await CardTransaction.aggregate([
    {
      $match: {
        card: { $in: cardIds },
        user: userId,
        type: { $in: ['Purchase', 'Installment'] },
        status: { $in: ['Due', 'Partial'] },
        deletedAt: null,
      },
    },
    {
      $group: {
        _id: '$card',
        total: { $sum: { $subtract: ['$amount', { $ifNull: ['$paidAmount', 0] }] } },
      },
    },
  ]);

  const balanceMap = new Map(aggBalances.map((row) => [row._id.toString(), Math.max(0, row.total || 0)]));
  const cardBalances = cards.map((card) => ({
    card,
    balance: balanceMap.get(card._id.toString()) || 0,
  }));

  const portfolio = checkPortfolioUtilization(cardBalances);
  res.json(portfolio);
}));

// =============================================
// --- Phase 8: Cycle Reconciliation ---
// =============================================
router.post('/reconcile/:cardId', auth, validate({ params: cardIdParamsSchema, body: reconcileSchema }), asyncHandler(async (req, res) => {
  const { cardId } = getValidated(req, 'params');
  const { cycleStart, cycleEnd, actualStatementBalance } = getValidated(req, 'body');

  const card = await CreditCard.findOne({ _id: cardId, user: req.effectiveUserId, deletedAt: null });
  if (!card) {
    throw new NotFoundError('Card not found');
  }

  const report = await reconcileCycle(
    card,
    cycleStart,
    cycleEnd,
    actualStatementBalance,
    req.effectiveUserId
  );

  res.json(report);
}));

module.exports = router;
