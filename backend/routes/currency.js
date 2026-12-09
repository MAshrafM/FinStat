// backend/routes/currency.js
const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const Currency = require('../models/Currency');
const ForexRateHistory = require('../models/ForexRateHistory');
const mongoose = require('mongoose');
const validate = require('../middleware/validate');
const idempotency = require('../middleware/idempotency');
const asyncHandler = require('../utils/asyncHandler');
const { NotFoundError, ForbiddenError } = require('../utils/errors');
const {
  createSchema,
  updateSchema,
  paramsSchema,
} = require('../validationSchemas/currencySchemas');
const { getValidated, clampListLimit } = require('../utils/requestHelpers');
const { toPiastres } = require('../utils/currencyUtils');
const { executeInTransaction } = require('../utils/ledgerHelpers');
const marketPriceService = require('../utils/marketPriceService');
const { invalidatePortfolioCache } = require('../utils/portfolioService');
const {
  createExpenditureFromCurrencyPurchase,
  reverseIncomeExpenditure,
  syncCurrencyExpenditure,
} = require('../utils/incomeBridge');
const {
  normalizeCurrencyCode,
  fetchLatestRates,
  revalueCurrencyHolding,
  revalueAllCurrencyHoldings,
} = require('../utils/forexRevaluation');

/**
 * Helper to compute derived valuation metrics for a currency holding.
 */
function enrichCurrencyHolding(currencyDoc) {
  const plain = currencyDoc.toObject ? currencyDoc.toObject() : { ...currencyDoc };
  const amount = Number(plain.amount || 0);
  const purchaseRate = Number(plain.purchaseRate || (amount > 0 && plain.price ? plain.price / amount : 0));
  const currentRate = Number(plain.currentRate || purchaseRate);

  const costBasisInPiastres = plain.priceInPiastres || Math.round(amount * purchaseRate * 100);
  const currentValueInPiastres = plain.currentValueInPiastres || Math.round(amount * currentRate * 100);
  const unrealizedGainLossInPiastres = currentValueInPiastres - costBasisInPiastres;

  const costBasis = Number((costBasisInPiastres / 100).toFixed(2));
  const currentValue = Number((currentValueInPiastres / 100).toFixed(2));
  const unrealizedGainLoss = Number((unrealizedGainLossInPiastres / 100).toFixed(2));
  const gainLossPercentage = costBasis > 0 ? Number(((unrealizedGainLoss / costBasis) * 100).toFixed(2)) : 0;

  return {
    ...plain,
    currencyCode: plain.currencyCode || normalizeCurrencyCode(plain.name),
    purchaseRate,
    currentRate,
    costBasisInPiastres,
    costBasis,
    currentValueInPiastres,
    currentValue,
    unrealizedForexGainLossInPiastres: unrealizedGainLossInPiastres,
    unrealizedGainLoss,
    gainLossPercentage,
  };
}

// @route   GET api/currency
// @desc    Get all active currencies with valuations and health indicators
router.get('/', auth, asyncHandler(async (req, res) => {
  const limit = clampListLimit(req.query.limit);
  const currencies = await Currency.find({ user: req.effectiveUserId, deletedAt: null })
    .sort({ date: -1 })
    .limit(limit);
  const enriched = currencies.map(enrichCurrencyHolding);
  res.json(enriched);
}));

// @route   POST api/currency
// @desc    Create a new currency entry and initialize valuation
router.post('/', auth, validate({ body: createSchema }), idempotency, asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const validatedBody = getValidated(req, 'body');
  const code = validatedBody.currencyCode || normalizeCurrencyCode(validatedBody.name);
  const purchaseRate = validatedBody.purchaseRate || (validatedBody.amount > 0 ? Number((validatedBody.price / validatedBody.amount).toFixed(4)) : 0);

  let latestRateInfo = null;
  try {
    latestRateInfo = await fetchLatestRates();
  } catch (_err) {
    latestRateInfo = null;
  }

  const enriched = await executeInTransaction(async (session) => {
    const doc = new Currency({
      ...validatedBody,
      currencyCode: code,
      purchaseRate,
      user: req.effectiveUserId,
      priceInPiastres: toPiastres(validatedBody.price),
    });

    if (latestRateInfo) {
      revalueCurrencyHolding(doc, latestRateInfo.rates, {
        rateSource: validatedBody.rateSource || latestRateInfo.rateSource,
        isStale: latestRateInfo.isStale,
        manualRate: validatedBody.currentRate || null,
      });
    } else {
      doc.currentRate = purchaseRate;
      doc.currentValueInPiastres = doc.priceInPiastres;
      doc.unrealizedForexGainLossInPiastres = 0;
      doc.rateSource = 'fallback';
      doc.isStale = true;
    }

    await doc.save({ session });

    await createExpenditureFromCurrencyPurchase({
      currency: doc,
      sourceAccount: validatedBody.sourceAccount,
      user: req.effectiveUserId,
      session,
    });

    const payload = enrichCurrencyHolding(doc);
    if (res.locals.completeIdempotency) {
      await res.locals.completeIdempotency(session, 201, payload);
    }
    return payload;
  }, { userId: req.effectiveUserId });

  invalidatePortfolioCache(req.effectiveUserId);
  res.status(201).json(enriched);
}));

// @route   POST api/currency/revalue
// @desc    Manually trigger revaluation for all user holdings synchronously
router.post('/revalue', auth, asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const result = await revalueAllCurrencyHoldings(req.effectiveUserId, { saveSnapshot: true });
  const updatedHoldings = await Currency.find({ user: req.effectiveUserId, deletedAt: null }).sort({ date: -1 });

  res.json({
    success: true,
    message: `Successfully revalued ${result.updated} currency holding(s)`,
    ...result,
    holdings: updatedHoldings.map(enrichCurrencyHolding),
  });
}));

// @route   GET api/currency/rate-history
// @desc    Get historical exchange rate snapshots (paginated/filtered)
router.get('/rate-history', auth, asyncHandler(async (req, res) => {
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 30));
  const currencyCode = req.query.currencyCode ? req.query.currencyCode.toUpperCase() : null;

  const snapshots = await ForexRateHistory.find().sort({ date: -1 }).limit(limit);

  const formatted = snapshots.map((s) => {
    const ratesMap = s.rates instanceof Map ? Object.fromEntries(s.rates) : s.rates;
    return {
      _id: s._id,
      date: s.date,
      baseCurrency: s.baseCurrency || 'EGP',
      source: s.source,
      rate: currencyCode ? ratesMap[currencyCode] || null : null,
      rates: ratesMap,
    };
  });

  res.json(formatted);
}));

// @route   GET api/currency/summary
// @desc    Aggregated currency holdings by name/code
router.get('/summary', auth, asyncHandler(async (req, res) => {
  const summary = await Currency.aggregate([
    {
      $match: { user: new mongoose.Types.ObjectId(req.effectiveUserId), deletedAt: null }
    },
    {
      $group: {
        _id: "$name",
        totalAmount: { $sum: "$amount" },
        totalPrice: { $sum: "$price" },
      }
    }
  ]);
  res.json(summary);
}));

// @route   GET api/currency/price
// @desc    Get live CIB currency price feed
router.get('/price', auth, asyncHandler(async (req, res) => {
  const forceRefresh = req.query.refresh === 'true';
  const result = await marketPriceService.getCurrencyRates({ forceRefresh });
  res.json(result.data);
}));

// @route   GET api/currency/:id
// @desc    Get a single Currency by ID with enriched valuation metrics
router.get('/:id', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  const { id } = getValidated(req, 'params');
  const currency = await Currency.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null });
  if (!currency) {
    throw new NotFoundError('Currency not found');
  }
  res.json(enrichCurrencyHolding(currency));
}));

// @route   PUT api/currency/:id
// @desc    Update a Currency holding
router.put('/:id', auth, validate({ params: paramsSchema, body: updateSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');
  const validatedBody = getValidated(req, 'body');

  let latestRateInfo = null;
  try {
    latestRateInfo = await fetchLatestRates();
  } catch (_err) {
    latestRateInfo = null;
  }

  const currency = await executeInTransaction(async (session) => {
    const existing = await Currency.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null }).session(session);
    if (!existing) {
      throw new NotFoundError('Currency not found');
    }

    const updateData = { ...validatedBody };
    if (validatedBody.price !== undefined) {
      updateData.priceInPiastres = toPiastres(validatedBody.price);
    }

    const newAmount = validatedBody.amount ?? existing.amount;
    const newPrice = validatedBody.price ?? existing.price;
    if (!validatedBody.purchaseRate && newAmount > 0 && newPrice > 0) {
      updateData.purchaseRate = Number((newPrice / newAmount).toFixed(4));
    }

    const updated = await Currency.findOneAndUpdate(
      { _id: id, user: req.effectiveUserId, deletedAt: null },
      { $set: updateData },
      { new: true, runValidators: true, session }
    );
    if (!updated) {
      throw new NotFoundError('Currency not found');
    }

    if (latestRateInfo) {
      revalueCurrencyHolding(updated, latestRateInfo.rates, {
        rateSource: validatedBody.rateSource || latestRateInfo.rateSource,
        isStale: latestRateInfo.isStale,
        manualRate: validatedBody.currentRate || null,
      });
      await updated.save({ session });
    }

    if (updated.linkedExpenditureId) {
      await syncCurrencyExpenditure({
        currency: updated,
        updateData: validatedBody,
        user: req.effectiveUserId,
        session,
      });
    }

    return updated;
  }, { userId: req.effectiveUserId });

  invalidatePortfolioCache(req.effectiveUserId);
  res.json(enrichCurrencyHolding(currency));
}));

// @route   DELETE api/currency/:id
// @desc    Soft delete a Currency holding
router.delete('/:id', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');

  await executeInTransaction(async (session) => {
    const currency = await Currency.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null }).session(session);
    if (!currency) {
      throw new NotFoundError('Currency not found');
    }
    if (currency.linkedExpenditureId) {
      await reverseIncomeExpenditure(currency.linkedExpenditureId, req.effectiveUserId, session);
    }

    await currency.softDelete(session);
  }, { userId: req.effectiveUserId });

  invalidatePortfolioCache(req.effectiveUserId);
  res.json({ msg: 'Currency deleted successfully' });
}));

// @route   POST api/currency/:id/restore
// @desc    Restore a soft-deleted currency
router.post('/:id/restore', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');

  const currency = await executeInTransaction(async (session) => {
    const doc = await Currency.findOne({ _id: id, user: req.effectiveUserId, deletedAt: { $ne: null } }).session(session);
    if (!doc) {
      throw new NotFoundError('Soft-deleted currency not found');
    }
    await doc.restore(session);

    await createExpenditureFromCurrencyPurchase({
      currency: doc,
      sourceAccount: doc.sourceAccount,
      user: req.effectiveUserId,
      session,
    });

    return doc;
  }, { userId: req.effectiveUserId });

  invalidatePortfolioCache(req.effectiveUserId);
  res.json({ msg: 'Currency restored successfully', currency: enrichCurrencyHolding(currency) });
}));

module.exports = router;
