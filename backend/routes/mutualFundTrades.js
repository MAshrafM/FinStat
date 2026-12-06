// backend/routes/mutualFundTrades.js
const express = require('express');
const router = express.Router();
const MutualFundTrade = require('../models/MutualFundTrade');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const idempotency = require('../middleware/idempotency');
const asyncHandler = require('../utils/asyncHandler');
const { NotFoundError, ForbiddenError, BadRequestError } = require('../utils/errors');
const {
  createExpenditureFromMfBuy,
  createExpenditureFromMfCoupon,
  reverseMfTradeExpenditure,
  syncMfTradeExpenditure,
} = require('../utils/incomeBridge');
const {
  createSchema,
  updateSchema,
  paramsSchema,
  querySchema,
} = require('../validationSchemas/mutualFundSchemas');
const { getValidated } = require('../utils/requestHelpers');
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
  const trades = await MutualFundTrade.find({ user: req.effectiveUserId, deletedAt: null }).sort({ date: -1, createdAt: -1 });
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
router.post('/batch-prices', auth, asyncHandler(async (req, res) => {
  const { names, forceRefresh = false } = req.body || {};
  if (!Array.isArray(names) || names.length === 0) {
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
// @desc    Get a summary of mutual funds grouped by fund code
router.get('/summary', auth, asyncHandler(async (req, res) => {
  const summary = await MutualFundTrade.aggregate([
    {
      $match: { user: new mongoose.Types.ObjectId(req.effectiveUserId), deletedAt: null }
    },
    {
      $group: {
        _id: {
          code: "$code",
          name: "$name"
        },
        totalBuyValue: {
          $sum: { $cond: [{ $eq: ["$type", "Buy"] }, "$totalValue", 0] }
        },
        totalSellValue: {
          $sum: { $cond: [{ $eq: ["$type", "Sell"] }, "$totalValue", 0] }
        },
        totalUnitsBought: {
          $sum: { $cond: [{ $eq: ["$type", "Buy"] }, "$units", 0] }
        },
        totalUnitsSold: {
          $sum: { $cond: [{ $eq: ["$type", "Sell"] }, "$units", 0] }
        },
        totalCouponValue: {
          $sum: { $cond: [{ $eq: ["$type", "Coupon"] }, "$totalValue", 0] }
        }
      }
    },
    {
      $addFields: {
        currentUnits: {
          $subtract: ["$totalUnitsBought", "$totalUnitsSold"]
        },
        averagePrice: {
          $cond: [
            { $gt: ["$totalUnitsBought", 0] },
            { $divide: ["$totalBuyValue", "$totalUnitsBought"] },
            0
          ]
        }
      }
    },
    {
      $addFields: {
        totalValue: {
          $subtract: ["$totalBuyValue", "$totalSellValue"]
        }
      }
    },
    {
      $sort: {
        "_id.name": 1
      }
    }
  ]);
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
    if (targetType === 'Sell') {
      const targetCode = validatedBody.code ?? existing.code;
      const targetUnits = validatedBody.units ?? existing.units;
      const hasUnits = await validateAvailableMfUnits(req.effectiveUserId, targetCode, targetUnits, existing._id, session);
      if (!hasUnits) {
        throw new BadRequestError('Insufficient mutual fund units available to sell');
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
      const hasRemaining = await validateAvailableMfUnits(req.effectiveUserId, trade.code, trade.units, trade._id, session);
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
    await doc.restore(session);
    if (doc.type === 'Buy') {
      await createExpenditureFromMfBuy({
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
