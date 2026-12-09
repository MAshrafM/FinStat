// backend/routes/mutualFundTrades.js
const express = require('express');
const router = express.Router();
const MutualFundTrade = require('../models/MutualFundTrade');
const User = require('../models/User');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const idempotency = require('../middleware/idempotency');
const asyncHandler = require('../utils/asyncHandler');
const { NotFoundError, ForbiddenError, BadRequestError } = require('../utils/errors');
const {
  createExpenditureFromMfBuy,
  createExpenditureFromMfSell,
  createExpenditureFromMfCoupon,
  reverseMfTradeExpenditure,
  syncMfTradeExpenditure,
} = require('../utils/incomeBridge');
const { calculateCostBasis } = require('../utils/costBasisEngine');
const {
  createSchema,
  updateSchema,
  paramsSchema,
  querySchema,
  batchPricesSchema,
} = require('../validationSchemas/mutualFundSchemas');
const { getValidated, clampListLimit } = require('../utils/requestHelpers');
const { toPiastres } = require('../utils/currencyUtils');
const { executeInTransaction } = require('../utils/ledgerHelpers');
const marketPriceService = require('../utils/marketPriceService');
const { invalidatePortfolioCache } = require('../utils/portfolioService');

// @route   GET api/mutual-funds
// @desc    Get all active mutual fund trades (with pagination)
router.get('/', auth, validate({ query: querySchema }), asyncHandler(async (req, res) => {
  const { page, limit, type } = getValidated(req, 'query');
  const skip = (page - 1) * limit;

  const query = { user: req.effectiveUserId, deletedAt: null };
  if (type && type !== 'all') {
    query.type = type;
  }

  const trades = await MutualFundTrade.find(query).sort({ date: -1, createdAt: -1 }).skip(skip).limit(limit);
  const total = await MutualFundTrade.countDocuments(query);
  res.json({
    data: trades,
    totalPages: Math.ceil(total / limit),
    currentPage: page,
  });
}));

router.get('/code/:code', auth, asyncHandler(async (req, res) => {
  const trade = await MutualFundTrade.find({ code: req.params.code, user: req.effectiveUserId, deletedAt: null });
  if (!trade || trade.length === 0) {
    throw new NotFoundError('Trade not found');
  }
  res.json(trade);
}));

router.get('/all', auth, asyncHandler(async (req, res) => {
  const limit = clampListLimit(req.query.limit);
  const trades = await MutualFundTrade.find({ user: req.effectiveUserId, deletedAt: null })
    .sort({ date: -1, createdAt: -1 })
    .limit(limit)
    .lean();
  res.json(trades);
}));

// @route   GET api/mutual-funds/last-price
// @desc    Get the last price of a mutual fund
router.get('/last-price', auth, asyncHandler(async (req, res) => {
  const fundName = req.query.name;
  const forceRefresh = req.query.refresh === 'true';
  const result = await marketPriceService.getFundPrice(fundName, { forceRefresh });
  res.json(result.data);
}));

// @route   POST api/mutual-funds/batch-prices
// @desc    Get latest prices for multiple mutual funds in a single round-trip (max 50)
router.post('/batch-prices', auth, validate({ body: batchPricesSchema }), asyncHandler(async (req, res) => {
  const { names, forceRefresh = false } = getValidated(req, 'body');
  if (names.length === 0) {
    return res.json({ prices: [] });
  }

  const uniqueNames = [...new Set(names.filter((n) => typeof n === 'string' && n.trim().length > 0))].slice(0, 50);

  const prices = await Promise.all(
    uniqueNames.map(async (name) => {
      try {
        const result = await marketPriceService.getFundPrice(name, { forceRefresh });
        const rows = result?.data?.rows;
        const matchedRow = Array.isArray(rows) ? rows.find((r) => r.name === name) : null;
        return {
          name,
          lastPrice: matchedRow?.price || 0,
          isLive: result.isLive ?? false,
          isStale: result.isStale ?? true,
          source: result.source || 'cache',
        };
      } catch (_err) {
        return { name, lastPrice: 0, isLive: false, isStale: true, source: 'error' };
      }
    })
  );

  res.json({ prices });
}));

async function validateAvailableMfUnits(userId, code, requestedUnits, excludeTradeId = null, session = null) {
  const query = MutualFundTrade.find({
    user: userId,
    code,
    deletedAt: null,
  });
  if (session) query.session(session);
  const userTrades = await query;

  let netUnits = 0;
  for (const t of userTrades) {
    if (excludeTradeId && t._id.toString() === excludeTradeId.toString()) continue;
    if (t.type === 'Buy') netUnits += (t.units || 0);
    else if (t.type === 'Sell') netUnits -= (t.units || 0);
  }
  return netUnits >= Number(requestedUnits || 0);
}

/**
 * Validates that updating a mutual fund trade (units, code, or type) leaves
 * netUnits >= 0 across every affected fund code (AUD2-FUNC-006).
 */
async function validateMfUpdateUnits(userId, existing, { code, type, units }, session = null) {
  const affectedCodes = new Set([existing.code, code].filter(Boolean));
  for (const fundCode of affectedCodes) {
    const query = MutualFundTrade.find({
      user: userId,
      code: fundCode,
      deletedAt: null,
    });
    if (session) query.session(session);
    const trades = await query;

    let netUnits = 0;
    for (const t of trades) {
      if (t._id.toString() === existing._id.toString()) continue;
      if (t.type === 'Buy') netUnits += Number(t.units || 0);
      else if (t.type === 'Sell') netUnits -= Number(t.units || 0);
    }

    if (fundCode === code) {
      if (type === 'Buy') netUnits += Number(units || 0);
      else if (type === 'Sell') netUnits -= Number(units || 0);
    }

    if (netUnits < -1e-6) {
      return false;
    }
  }
  return true;
}

// @route   POST api/mutual-funds
// @desc    Create a new trade
router.post('/', auth, validate({ body: createSchema }), idempotency, asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const validatedBody = getValidated(req, 'body');

  const newTrade = await executeInTransaction(async (session) => {
    if (validatedBody.type === 'Sell') {
      const hasUnits = await validateAvailableMfUnits(
        req.effectiveUserId,
        validatedBody.code,
        validatedBody.units,
        null,
        session
      );
      if (!hasUnits) {
        throw new BadRequestError('Insufficient mutual fund units available to sell');
      }
    }

    const doc = new MutualFundTrade({
      ...validatedBody,
      user: req.effectiveUserId,
      priceInPiastres: toPiastres(validatedBody.price),
      feesInPiastres: toPiastres(validatedBody.fees),
      totalValueInPiastres: toPiastres(validatedBody.totalValue),
    });
    await doc.save({ session });

    if (doc.type === 'Buy') {
      await createExpenditureFromMfBuy({
        mfTrade: doc,
        sourceAccount: validatedBody.sourceAccount,
        user: req.effectiveUserId,
        session,
      });
    } else if (doc.type === 'Sell') {
      await createExpenditureFromMfSell({
        mfTrade: doc,
        destinationAccount: validatedBody.destinationAccount,
        user: req.effectiveUserId,
        session,
      });
    } else if (doc.type === 'Coupon') {
      await createExpenditureFromMfCoupon({
        mfTrade: doc,
        destinationAccount: validatedBody.destinationAccount,
        user: req.effectiveUserId,
        session,
      });
    }

    if (res.locals.completeIdempotency) {
      await res.locals.completeIdempotency(session, 201, doc);
    }

    return doc;
  }, { userId: req.effectiveUserId });

  invalidatePortfolioCache(req.effectiveUserId);
  res.status(201).json(newTrade);
}));

// @route   GET api/mutual-funds/summary
// @desc    Get a summary of mutual funds grouped by fund code using costBasisEngine (AUD2-FUNC-006)
router.get('/summary', auth, asyncHandler(async (req, res) => {
  const userObjectId = new mongoose.Types.ObjectId(req.effectiveUserId);
  const [userDoc, rawTrades] = await Promise.all([
    User.findById(userObjectId).select('costBasisMethod'),
    MutualFundTrade.find({ user: userObjectId, deletedAt: null }).sort({ date: 1, createdAt: 1 }),
  ]);
  const costBasisMethod = userDoc?.costBasisMethod || 'average';

  const groupMap = new Map();
  for (const t of rawTrades) {
    const key = t.code;
    if (!groupMap.has(key)) {
      groupMap.set(key, { code: t.code, name: t.name, trades: [] });
    }
    groupMap.get(key).trades.push({
      _id: t._id,
      date: t.date,
      type: t.type === 'Coupon' ? 'Dividend' : t.type,
      shares: t.type === 'Coupon' ? 0 : Number(t.units || 0),
      price: Number(t.price || 0),
      totalValue: Number(t.totalValue || 0),
      fees: Number(t.fees || 0),
    });
  }

  const summary = [];
  for (const group of groupMap.values()) {
    const cost = calculateCostBasis(group.trades, costBasisMethod);
    const averagePrice = cost.currentShares > 0
      ? Number((cost.remainingCostBasis / cost.currentShares).toFixed(4))
      : Number(cost.averageBuyPrice.toFixed(4));

    summary.push({
      _id: {
        code: group.code,
        name: group.name,
      },
      totalBuyValue: cost.totalBuyValue,
      totalSellValue: cost.totalSellValue,
      totalUnitsBought: cost.totalSharesBought,
      totalUnitsSold: cost.totalSharesSold,
      totalCouponValue: cost.totalDividendValue,
      currentUnits: cost.currentShares,
      averagePrice,
      totalValue: cost.remainingCostBasis,
      remainingCostBasis: cost.remainingCostBasis,
      realizedPnL: cost.totalRealizedReturn,
    });
  }

  summary.sort((a, b) => (a._id.name || '').localeCompare(b._id.name || ''));
  res.json(summary);
}));

// @route   GET api/mutual-funds/:id
// @desc    Get a single trade by ID
router.get('/:id', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  const { id } = getValidated(req, 'params');
  const trade = await MutualFundTrade.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null });
  if (!trade) {
    throw new NotFoundError('Trade not found');
  }
  res.json(trade);
}));

// @route   PUT api/mutual-funds/:id
// @desc    Update a trade
router.put('/:id', auth, validate({ params: paramsSchema, body: updateSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');
  const validatedBody = getValidated(req, 'body');

  const trade = await executeInTransaction(async (session) => {
    const existing = await MutualFundTrade.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null }).session(session);
    if (!existing) {
      throw new NotFoundError('Trade not found');
    }

    const targetType = validatedBody.type ?? existing.type;
    const targetCode = validatedBody.code ?? existing.code;
    const targetUnits = validatedBody.units ?? existing.units;
    if (
      validatedBody.type !== undefined ||
      validatedBody.code !== undefined ||
      validatedBody.units !== undefined
    ) {
      const unitsValid = await validateMfUpdateUnits(
        req.effectiveUserId,
        existing,
        { code: targetCode, type: targetType, units: targetUnits },
        session
      );
      if (!unitsValid) {
        throw new BadRequestError('Insufficient mutual fund units available for this update');
      }
    }

    const updateData = { ...validatedBody };
    if (validatedBody.price !== undefined) {
      updateData.priceInPiastres = toPiastres(validatedBody.price);
    }
    if (validatedBody.fees !== undefined) {
      updateData.feesInPiastres = toPiastres(validatedBody.fees);
    }
    if (validatedBody.totalValue !== undefined) {
      updateData.totalValueInPiastres = toPiastres(validatedBody.totalValue);
    }

    const updated = await MutualFundTrade.findOneAndUpdate(
      { _id: id, user: req.effectiveUserId, deletedAt: null },
      { $set: updateData },
      { new: true, runValidators: true, session }
    );
    if (!updated) {
      throw new NotFoundError('Trade not found');
    }

    await syncMfTradeExpenditure({
      mfTrade: updated,
      updateData,
      sourceAccount: validatedBody.sourceAccount,
      destinationAccount: validatedBody.destinationAccount,
      user: req.effectiveUserId,
      session,
    });

    return updated;
  }, { userId: req.effectiveUserId });

  invalidatePortfolioCache(req.effectiveUserId);
  res.json(trade);
}));

// @route   DELETE api/mutual-funds/:id
// @desc    Soft delete a trade
router.delete('/:id', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');

  await executeInTransaction(async (session) => {
    const trade = await MutualFundTrade.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null }).session(session);
    if (!trade) {
      throw new NotFoundError('Trade not found');
    }

    if (trade.type === 'Buy') {
      const hasRemaining = await validateAvailableMfUnits(req.effectiveUserId, trade.code, 0, trade._id, session);
      if (!hasRemaining) {
        throw new BadRequestError('Cannot delete Buy trade: subsequent sell transactions depend on these units');
      }
    }

    await reverseMfTradeExpenditure(trade._id, req.effectiveUserId, session);
    await trade.softDelete(session);
  }, { userId: req.effectiveUserId });

  invalidatePortfolioCache(req.effectiveUserId);
  res.json({ msg: 'Trade deleted successfully' });
}));

// @route   POST api/mutual-funds/:id/restore
// @desc    Restore a soft-deleted trade
router.post('/:id/restore', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');

  const trade = await executeInTransaction(async (session) => {
    const doc = await MutualFundTrade.findOne({ _id: id, user: req.effectiveUserId, deletedAt: { $ne: null } }).session(session);
    if (!doc) {
      throw new NotFoundError('Soft-deleted trade not found');
    }
    if (doc.type === 'Sell') {
      const hasUnits = await validateAvailableMfUnits(req.effectiveUserId, doc.code, doc.units, doc._id, session);
      if (!hasUnits) {
        throw new BadRequestError('Insufficient mutual fund units available to restore this Sell trade');
      }
    }
    doc.linkedExpenditureId = null;
    await doc.restore(session);
    if (doc.type === 'Buy') {
      await createExpenditureFromMfBuy({
        mfTrade: doc,
        user: req.effectiveUserId,
        session,
      });
    } else if (doc.type === 'Sell') {
      await createExpenditureFromMfSell({
        mfTrade: doc,
        user: req.effectiveUserId,
        session,
      });
    } else if (doc.type === 'Coupon' && doc.autoReinvest !== true) {
      await createExpenditureFromMfCoupon({
        mfTrade: doc,
        user: req.effectiveUserId,
        session,
      });
    }
    return doc;
  }, { userId: req.effectiveUserId });

  invalidatePortfolioCache(req.effectiveUserId);
  res.json({ msg: 'Trade restored successfully', trade });
}));

module.exports = router;
