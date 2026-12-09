// backend/routes/debtPayoff.js
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const idempotency = require('../middleware/idempotency');
const asyncHandler = require('../utils/asyncHandler');
const { executeInTransaction } = require('../utils/ledgerHelpers');
const { NotFoundError, ForbiddenError, ConflictError } = require('../utils/errors');
const CreditCard = require('../models/CreditCard');
const CardTransaction = require('../models/CardTransaction');
const DebtPayoffPlan = require('../models/DebtPayoffPlan');
const {
  calculatePayoffSchema,
  savePlanSchema,
  paramsSchema,
} = require('../validationSchemas/debtPayoffSchemas');
const { getValidated } = require('../utils/requestHelpers');
const { toPiastres } = require('../utils/currencyUtils');
const {
  calculateSnowball,
  calculateAvalanche,
  calculateCustom,
  calculateMinimumOnly,
} = require('../utils/debtPayoffCalculator');

/**
 * Calculates a debt payoff schedule for Snowball, Avalanche, or Custom strategy.
 * Compares against Minimum-only baseline to compute interest savings.
 */
router.post('/calculate', auth, validate({ body: calculatePayoffSchema }), asyncHandler(async (req, res) => {
  const { strategy, monthlyBudget, cardIds, customOrder } = getValidated(req, 'body');
  const userId = new mongoose.Types.ObjectId(req.effectiveUserId);

  let cardQuery = { user: userId, deletedAt: null };
  if (cardIds && cardIds.length > 0) {
    cardQuery._id = { $in: cardIds.map((id) => new mongoose.Types.ObjectId(id)) };
  }

  const userCards = await CreditCard.find(cardQuery).lean();
  if (userCards.length === 0) {
    return res.json({
      strategy,
      monthlyBudget,
      schedule: [],
      projectedPayoffDate: new Date(),
      totalInterestPaidInPiastres: 0,
      totalInterestSavedInPiastres: 0,
      monthsToPayoff: 0,
      comparison: {
        snowball: { totalInterest: 0, months: 0 },
        avalanche: { totalInterest: 0, months: 0 },
        minimumOnly: { totalInterest: 0, months: 0 },
      },
    });
  }

  // Calculate current outstanding balance and minimum payment for each card in a single aggregation
  const targetCardIds = userCards.map((c) => c._id);
  const cardBalances = await CardTransaction.aggregate([
    {
      $match: {
        card: { $in: targetCardIds },
        user: userId,
        type: { $in: ['Purchase', 'Installment'] },
        status: { $in: ['Due', 'Partial'] },
        deletedAt: null,
      },
    },
    {
      $group: {
        _id: '$card',
        total: {
          $sum: { $subtract: ['$amount', { $ifNull: ['$paidAmount', 0] }] },
        },
        installmentMonthlyPrincipal: {
          $sum: {
            $cond: [
              { $eq: ['$type', 'Installment'] },
              {
                $ifNull: [
                  '$installmentDetails.monthlyPrincipal',
                  {
                    $cond: [
                      { $gt: [{ $ifNull: ['$installmentDetails.months', 0] }, 0] },
                      { $divide: ['$amount', '$installmentDetails.months'] },
                      0,
                    ],
                  },
                ],
              },
              0,
            ],
          },
        },
      },
    },
  ]);

  const balanceMap = new Map(cardBalances.map((b) => [b._id.toString(), b]));

  const cardsPayload = [];
  for (const card of userCards) {
    const agg = balanceMap.get(card._id.toString());
    const balance = agg ? agg.total : 0;
    const installmentMonthly = agg ? (agg.installmentMonthlyPrincipal || 0) : 0;
    if (balance > 0) {
      const minPercent = (card.minimumPaymentPercent || 5) / 100;
      const fixedFloor = Number(card.minimumPaymentFixed) > 0 ? Number(card.minimumPaymentFixed) : 50;
      // AUD2-FUNC-024: Respect card.minimumPaymentFixed and active installment monthly principals
      const minPayment = Math.min(
        balance,
        Math.max(balance * minPercent, fixedFloor) + installmentMonthly
      );

      cardsPayload.push({
        cardId: card._id,
        name: card.name,
        balanceInPiastres: toPiastres(balance),
        minimumPaymentInPiastres: toPiastres(minPayment),
        apr: card.apr || 0,
      });
    }
  }

  const budgetInPiastres = toPiastres(monthlyBudget);

  // Compute all 3 for comparison
  const snowballResult = calculateSnowball(cardsPayload, budgetInPiastres);
  const avalancheResult = calculateAvalanche(cardsPayload, budgetInPiastres);
  const minOnlyResult = calculateMinimumOnly(cardsPayload);

  let selectedResult;
  if (strategy === 'snowball') {
    selectedResult = snowballResult;
  } else if (strategy === 'avalanche') {
    selectedResult = avalancheResult;
  } else {
    selectedResult = calculateCustom(cardsPayload, budgetInPiastres, customOrder || []);
  }

  const interestSaved = Math.max(0, minOnlyResult.totalInterestPaidInPiastres - selectedResult.totalInterestPaidInPiastres);

  res.json({
    strategy,
    monthlyBudget,
    monthlyBudgetInPiastres: budgetInPiastres,
    cards: cardsPayload,
    schedule: selectedResult.schedule,
    monthsToPayoff: selectedResult.monthsToPayoff,
    projectedPayoffDate: selectedResult.projectedPayoffDate,
    totalInterestPaidInPiastres: selectedResult.totalInterestPaidInPiastres,
    totalInterestSavedInPiastres: interestSaved,
    comparison: {
      snowball: {
        totalInterestPaidInPiastres: snowballResult.totalInterestPaidInPiastres,
        monthsToPayoff: snowballResult.monthsToPayoff,
        projectedPayoffDate: snowballResult.projectedPayoffDate,
      },
      avalanche: {
        totalInterestPaidInPiastres: avalancheResult.totalInterestPaidInPiastres,
        monthsToPayoff: avalancheResult.monthsToPayoff,
        projectedPayoffDate: avalancheResult.projectedPayoffDate,
      },
      minimumOnly: {
        totalInterestPaidInPiastres: minOnlyResult.totalInterestPaidInPiastres,
        monthsToPayoff: minOnlyResult.monthsToPayoff,
        projectedPayoffDate: minOnlyResult.projectedPayoffDate,
      },
    },
  });
}));

/**
 * Lists user's saved debt payoff plans.
 */
router.get('/plans', auth, asyncHandler(async (req, res) => {
  const plans = await DebtPayoffPlan.find({ user: req.effectiveUserId, deletedAt: null })
    .populate({ path: 'cards.cardId', select: 'name bank limit', options: { includeDeleted: true } })
    .sort({ createdAt: -1 });
  res.json(plans);
}));

/**
 * Saves a debt payoff plan.
 */
router.post('/plans', auth, validate({ body: savePlanSchema }), idempotency, asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const validatedBody = getValidated(req, 'body');

  // Gated test concurrency delay hook (strictly in test environment)
  if (process.env.NODE_ENV === 'test' && req.headers['x-test-delay']) {
    const delay = Math.min(parseInt(req.headers['x-test-delay'], 10) || 0, 1000);
    if (delay > 0) {
      await new Promise((r) => setTimeout(r, delay));
    }
  }

  try {
    const newPlan = await executeInTransaction(async (session) => {
      // Deactivate any previously active plan atomically
      await DebtPayoffPlan.updateMany(
        { user: req.effectiveUserId, isActive: true, deletedAt: null },
        { $set: { isActive: false } },
        { session }
      );

      const doc = new DebtPayoffPlan({
        ...validatedBody,
        user: req.effectiveUserId,
        monthlyBudgetInPiastres: toPiastres(validatedBody.monthlyBudget),
        isActive: true,
      });
      await doc.save({ session });
      if (res.locals.completeIdempotency) {
        await res.locals.completeIdempotency(session, 201, doc);
      }
      return doc;
    }, { userId: req.effectiveUserId, acquireLedgerLock: false });
    res.status(201).json(newPlan);
  } catch (err) {
    if (
      err.code === 11000 ||
      err.codeName === 'DuplicateKey' ||
      (err.message && err.message.includes('E11000'))
    ) {
      throw new ConflictError('Another debt payoff plan is currently being activated. Please retry.');
    }
    throw err;
  }
}));

/**
 * Soft deletes a debt payoff plan.
 */
router.delete('/plans/:id', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');
  const plan = await DebtPayoffPlan.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null });
  if (!plan) throw new NotFoundError('Plan not found');

  plan.isActive = false;
  await plan.softDelete();
  res.json({ msg: 'Debt payoff plan deleted successfully' });
}));

module.exports = router;
