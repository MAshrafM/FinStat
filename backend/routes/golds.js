// backend/routes/golds.js
const express = require('express');
const router = express.Router();
const Gold = require('../models/Gold');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const idempotency = require('../middleware/idempotency');
const asyncHandler = require('../utils/asyncHandler');
const { NotFoundError, ForbiddenError } = require('../utils/errors');
const {
  createSchema,
  updateSchema,
  paramsSchema,
  querySchema,
} = require('../validationSchemas/goldSchemas');
const { getValidated, clampListLimit } = require('../utils/requestHelpers');
const { toPiastres } = require('../utils/currencyUtils');
const { executeInTransaction, withSession } = require('../utils/ledgerHelpers');
const marketPriceService = require('../utils/marketPriceService');
const fxService = require('../services/fxService');
const { invalidatePortfolioCache } = require('../utils/portfolioService');
const {
  createExpenditureFromGoldSale,
  createExpenditureFromGoldPurchase,
  reverseIncomeExpenditure,
  syncGoldPurchaseExpenditure,
  syncGoldSaleExpenditure,
} = require('../utils/incomeBridge');

// @route   GET api/golds
// @desc    Get all gold logs (with pagination)
router.get('/', auth, validate({ query: querySchema }), asyncHandler(async (req, res) => {
  const { page, limit, status, sortBy, sortOrder } = getValidated(req, 'query');
  const skip = (page - 1) * limit;

  const query = { user: req.effectiveUserId, deletedAt: null };
  if (status && status !== 'all') {
    query.status = status;
  }

  const sortOptions = {};
  if (sortBy) {
    sortOptions[sortBy] = sortOrder === 'desc' ? -1 : 1;
  } else {
    sortOptions.date = -1;
    sortOptions.createdAt = -1;
  }

  const logs = await Gold.find(query).sort(sortOptions).skip(skip).limit(limit).lean();
  const total = await Gold.countDocuments(query);
  res.json({
    data: logs,
    totalPages: Math.ceil(total / limit),
    currentPage: page,
  });
}));

// @route   GET api/golds/all
// @desc    Get all gold logs (without pagination)
router.get('/all', auth, asyncHandler(async (req, res) => {
  const limit = clampListLimit(req.query.limit);
  const logs = await Gold.find({ user: req.effectiveUserId, deletedAt: null })
    .sort({ date: -1, createdAt: -1 })
    .limit(limit)
    .lean();
  res.json(logs);
}));

// @route   GET api/golds/summary
// @desc    Get summary of gold logs
router.get('/summary', auth, asyncHandler(async (req, res) => {
  const summary = await Gold.aggregate([
    {
      $match: { user: new mongoose.Types.ObjectId(req.effectiveUserId), deletedAt: null }
    },
    {
      $group: {
        _id: {
          status: "$status",
          karat: "$karat"
        },
        totalWeight: { $sum: "$weight" },
        totalPaid: { $sum: "$paid" },
        totalSellingPrice: {
          $sum: {
            $cond: [
              { $eq: ["$status", "sold"] },
              { $multiply: [{ $ifNull: ["$sellingPrice", 0] }, "$weight"] },
              0
            ]
          }
        },
        itemCount: { $sum: 1 },
        totalHoldingDays: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $eq: ["$status", "sold"] },
                  { $ne: ["$sellingDate", null] }
                ]
              },
              { $divide: [{ $subtract: ["$sellingDate", "$date"] }, 1000 * 60 * 60 * 24] },
              0
            ]
          }
        },
        soldItemCountWithDate: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $eq: ["$status", "sold"] },
                  { $ne: ["$sellingDate", null] }
                ]
              },
              1,
              0
            ]
          }
        }
      }
    },
    {
      $project: {
        _id: 0,
        status: "$_id.status",
        karat: "$_id.karat",
        totalWeight: 1,
        totalPaid: 1,
        totalSellingPrice: 1,
        itemCount: 1,
        avgHoldingDays: {
          $cond: [
            { $gt: ["$soldItemCountWithDate", 0] },
            { $divide: ["$totalHoldingDays", "$soldItemCountWithDate"] },
            0
          ]
        }
      }
    }
  ]);
  res.json(summary);
}));

// @route   GET api/golds/price
// @desc    Get the current gold price per gram
router.get('/price', auth, asyncHandler(async (req, res) => {
  const forceRefresh = req.query.refresh === 'true';
  const result = await marketPriceService.getGoldPrices({ forceRefresh });
  res.json(result.data);
}));

// @route   GET api/golds/purchasing-power
// @desc    Get portfolio net worth purchasing power in 24K gold grams and USD, timeline & forex positions
router.get('/purchasing-power', auth, asyncHandler(async (req, res) => {
  const forceRefresh = req.query.refresh === 'true';
  const limit = req.query.limit ? parseInt(req.query.limit, 10) : undefined;
  const result = await fxService.calculatePurchasingPower(req.effectiveUserId, { forceRefresh, limit });
  res.json({
    success: true,
    ...result,
  });
}));

// @route   POST api/golds
// @desc    Create a new gold log
router.post('/', auth, validate({ body: createSchema }), idempotency, asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const validatedBody = getValidated(req, 'body');
  const newLog = await executeInTransaction(async (session) => {
    const doc = new Gold({
      ...validatedBody,
      user: req.effectiveUserId,
      priceInPiastres: toPiastres(validatedBody.price),
      paidInPiastres: toPiastres(validatedBody.paid),
      sellingPriceInPiastres: toPiastres(validatedBody.sellingPrice),
    });
    await doc.save({ session });
    await createExpenditureFromGoldPurchase({
      gold: doc,
      sourceAccount: validatedBody.sourceAccount,
      user: req.effectiveUserId,
      session,
    });
    if (doc.status === 'sold') {
      await createExpenditureFromGoldSale(doc, validatedBody.destinationAccount, req.effectiveUserId, session);
    }
    if (res.locals.completeIdempotency) {
      await res.locals.completeIdempotency(session, 201, doc);
    }
    return doc;
  }, { userId: req.effectiveUserId });
  invalidatePortfolioCache(req.effectiveUserId);
  res.status(201).json(newLog);
}));

// @route   GET api/golds/:id
// @desc    Get a single log by ID
router.get('/:id', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  const { id } = getValidated(req, 'params');
  const log = await Gold.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null });
  if (!log) {
    throw new NotFoundError('Gold log not found');
  }
  res.json(log);
}));

// @route   PUT api/golds/:id
// @desc    Update a log
router.put('/:id', auth, validate({ params: paramsSchema, body: updateSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');
  const validatedBody = getValidated(req, 'body');

  const log = await executeInTransaction(async (session) => {
    const existing = await withSession(Gold.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null }), session);
    if (!existing) {
      throw new NotFoundError('Gold log not found');
    }

    const updateData = { ...validatedBody };
    if (validatedBody.price !== undefined) {
      updateData.priceInPiastres = toPiastres(validatedBody.price);
    }
    if (validatedBody.paid !== undefined) {
      updateData.paidInPiastres = toPiastres(validatedBody.paid);
    }
    if (validatedBody.sellingPrice !== undefined) {
      updateData.sellingPriceInPiastres = toPiastres(validatedBody.sellingPrice);
    }

    const updated = await Gold.findOneAndUpdate(
      { _id: id, user: req.effectiveUserId, deletedAt: null },
      updateData,
      { new: true, runValidators: true, session }
    );

    if (updated.status === 'sold' && !updated.linkedExpenditureId) {
      await createExpenditureFromGoldSale(updated, validatedBody.destinationAccount, req.effectiveUserId, session);
    } else if (updated.status === 'sold' && updated.linkedExpenditureId) {
      // AUD2-FUNC-004: Propagate sellingPrice/weight/date/account edits to linked sale expenditure
      await syncGoldSaleExpenditure({
        gold: updated,
        updateData: validatedBody,
        user: req.effectiveUserId,
        session,
      });
    } else if (updated.status === 'hold' && updated.linkedExpenditureId) {
      await reverseIncomeExpenditure(updated.linkedExpenditureId, req.effectiveUserId, session);
      updated.linkedExpenditureId = null;
      await updated.save({ session });
    }

    if (updated.linkedPurchaseExpenditureId) {
      await syncGoldPurchaseExpenditure({
        gold: updated,
        updateData: validatedBody,
        user: req.effectiveUserId,
        session,
      });
    }

    return updated;
  }, { userId: req.effectiveUserId });

  invalidatePortfolioCache(req.effectiveUserId);
  res.json(log);
}));

// @route   DELETE api/golds/:id
// @desc    Soft delete a log
router.delete('/:id', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');

  await executeInTransaction(async (session) => {
    const log = await withSession(Gold.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null }), session);
    if (!log) {
      throw new NotFoundError('Gold log not found');
    }

    if (log.linkedPurchaseExpenditureId) {
      await reverseIncomeExpenditure(log.linkedPurchaseExpenditureId, req.effectiveUserId, session);
    }
    if (log.linkedExpenditureId) {
      await reverseIncomeExpenditure(log.linkedExpenditureId, req.effectiveUserId, session);
    }

    await log.softDelete(session);
  }, { userId: req.effectiveUserId });

  invalidatePortfolioCache(req.effectiveUserId);
  res.json({ msg: 'Log deleted successfully' });
}));

// @route   POST api/golds/:id/restore
// @desc    Restore a soft-deleted gold log
router.post('/:id/restore', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');

  const log = await executeInTransaction(async (session) => {
    const doc = await withSession(Gold.findOne({ _id: id, user: req.effectiveUserId, deletedAt: { $ne: null } }), session);
    if (!doc) {
      throw new NotFoundError('Soft-deleted gold log not found');
    }
    await doc.restore(session);
    await createExpenditureFromGoldPurchase({
      gold: doc,
      sourceAccount: doc.sourceAccount,
      user: req.effectiveUserId,
      session,
    });
    if (doc.status === 'sold') {
      await createExpenditureFromGoldSale(doc, doc.destinationAccount, req.effectiveUserId, session);
    }
    return doc;
  }, { userId: req.effectiveUserId });

  invalidatePortfolioCache(req.effectiveUserId);
  res.json({ msg: 'Gold log restored successfully', log });
}));

module.exports = router;
