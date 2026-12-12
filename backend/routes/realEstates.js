// backend/routes/realEstates.js
const express = require('express');
const router = express.Router();
const RealEstate = require('../models/RealEstate');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const idempotency = require('../middleware/idempotency');
const asyncHandler = require('../utils/asyncHandler');
const { executeInTransaction } = require('../utils/ledgerHelpers');
const { NotFoundError, ForbiddenError } = require('../utils/errors');
const {
  createSchema,
  updateSchema,
  paramsSchema,
  querySchema,
} = require('../validationSchemas/realEstateSchemas');
const { getValidated, escapeRegex, clampListLimit } = require('../utils/requestHelpers');
const { toPiastres } = require('../utils/currencyUtils');
const { invalidatePortfolioCache } = require('../utils/portfolioService');
const {
  createExpenditureFromRealEstatePurchase,
  createExpenditureFromRealEstateSale,
  reverseIncomeExpenditure,
} = require('../utils/incomeBridge');

// @route   GET api/real-estates
// @desc    Get all active real estate properties
router.get('/', auth, validate({ query: querySchema }), asyncHandler(async (req, res) => {
  const { status, type, search } = getValidated(req, 'query');
  const query = { user: req.effectiveUserId, deletedAt: null };

  if (status && status !== 'all') {
    query.status = status;
  }
  if (type && type !== 'all') {
    query.type = type;
  }
  if (search && search.trim() !== '') {
    const safeSearch = escapeRegex(search).slice(0, 100);
    query.$or = [
      { name: { $regex: safeSearch, $options: 'i' } },
      { location: { $regex: safeSearch, $options: 'i' } },
    ];
  }

  const limit = clampListLimit(req.query.limit);
  let propertiesQuery = RealEstate.find(query).sort({ purchaseDate: -1, createdAt: -1 });
  if (propertiesQuery && typeof propertiesQuery.limit === 'function') {
    propertiesQuery = propertiesQuery.limit(limit);
  }
  if (propertiesQuery && typeof propertiesQuery.lean === 'function') {
    propertiesQuery = propertiesQuery.lean();
  }
  const properties = await propertiesQuery;
  res.json(properties);
}));

// @route   GET api/real-estates/summary
// @desc    Get aggregated summary of real estate holdings
router.get('/summary', auth, asyncHandler(async (req, res) => {
  const userObjectId = new mongoose.Types.ObjectId(req.effectiveUserId);
  const summary = await RealEstate.aggregate([
    { $match: { user: userObjectId, deletedAt: null } },
    {
      $group: {
        _id: '$status',
        totalPaid: { $sum: '$purchasePrice' },
        totalValuation: { $sum: '$currentValuation' },
        totalSoldValue: { $sum: '$sellingPrice' },
        count: { $sum: 1 },
      },
    },
  ]);

  let ownedPaid = 0;
  let ownedValuation = 0;
  let ownedCount = 0;
  let soldPaid = 0;
  let soldValue = 0;
  let soldCount = 0;

  for (const s of summary) {
    if (s._id === 'Owned') {
      ownedPaid = s.totalPaid;
      ownedValuation = s.totalValuation;
      ownedCount = s.count;
    } else if (s._id === 'Sold') {
      soldPaid = s.totalPaid;
      soldValue = s.totalSoldValue;
      soldCount = s.count;
    }
  }

  res.json({
    owned: {
      totalPaid: ownedPaid,
      totalValuation: ownedValuation,
      unrealizedGain: ownedValuation - ownedPaid,
      gainPercentage: ownedPaid > 0 ? ((ownedValuation - ownedPaid) / ownedPaid) * 100 : 0,
      count: ownedCount,
    },
    sold: {
      totalPaid: soldPaid,
      totalSoldValue: soldValue,
      realizedGain: soldValue - soldPaid,
      count: soldCount,
    },
    totalProperties: ownedCount + soldCount,
  });
}));

// @route   POST api/real-estates
// @desc    Create a new real estate property
router.post('/', auth, validate({ body: createSchema }), idempotency, asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { syncToLedger, paymentMethod, ...propertyFields } = getValidated(req, 'body');
  const shouldSync = Boolean(syncToLedger);
  const targetMethod = paymentMethod || 'Bank';

  const newProperty = await executeInTransaction(async (session) => {
    const doc = new RealEstate({
      ...propertyFields,
      user: req.effectiveUserId,
      purchasePriceInPiastres: toPiastres(propertyFields.purchasePrice),
      currentValuationInPiastres: toPiastres(propertyFields.currentValuation),
      sellingPriceInPiastres: toPiastres(propertyFields.sellingPrice || 0),
    });
    await doc.save({ session });

    if (shouldSync) {
      const exp = await createExpenditureFromRealEstatePurchase({
        property: doc,
        paymentMethod: targetMethod,
        userId: req.effectiveUserId,
        session,
      });
      if (exp) {
        doc.linkedPurchaseExpenditureId = exp._id;
        await doc.save({ session });
      }
    }

    if (res.locals.completeIdempotency) {
      await res.locals.completeIdempotency(session, 201, doc);
    }
    return doc;
  }, { userId: req.effectiveUserId, acquireLedgerLock: shouldSync });
  invalidatePortfolioCache(req.effectiveUserId);
  res.status(201).json(newProperty);
}));

// @route   GET api/real-estates/:id
// @desc    Get a single property by ID
router.get('/:id', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  const { id } = getValidated(req, 'params');
  const property = await RealEstate.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null });
  if (!property) {
    throw new NotFoundError('Property not found');
  }
  res.json(property);
}));

// @route   PUT api/real-estates/:id
// @desc    Update a property
router.put('/:id', auth, validate({ params: paramsSchema, body: updateSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');
  const { syncToLedger, paymentMethod, ...validatedBody } = getValidated(req, 'body');
  const shouldSync = Boolean(syncToLedger);
  const targetMethod = paymentMethod || 'Bank';

  const updateData = { ...validatedBody };
  if (validatedBody.purchasePrice !== undefined) {
    updateData.purchasePriceInPiastres = toPiastres(validatedBody.purchasePrice);
  }
  if (validatedBody.currentValuation !== undefined) {
    updateData.currentValuationInPiastres = toPiastres(validatedBody.currentValuation);
  }
  if (validatedBody.sellingPrice !== undefined) {
    updateData.sellingPriceInPiastres = toPiastres(validatedBody.sellingPrice);
  }

  const property = await executeInTransaction(async (session) => {
    const updated = await RealEstate.findOneAndUpdate(
      { _id: id, user: req.effectiveUserId, deletedAt: null },
      { $set: updateData },
      { returnDocument: 'after', runValidators: true, ...(session ? { session } : {}) }
    );
    if (!updated) {
      throw new NotFoundError('Property not found');
    }

    if (
      shouldSync &&
      updated.status === 'Sold' &&
      updated.sellingPriceInPiastres > 0 &&
      !updated.linkedSaleExpenditureId
    ) {
      const exp = await createExpenditureFromRealEstateSale({
        property: updated,
        paymentMethod: targetMethod,
        userId: req.effectiveUserId,
        session,
      });
      if (exp) {
        updated.linkedSaleExpenditureId = exp._id;
        await updated.save(session ? { session } : undefined);
      }
    }

    return updated;
  }, { userId: req.effectiveUserId, acquireLedgerLock: shouldSync });
  invalidatePortfolioCache(req.effectiveUserId);
  res.json(property);
}));

// @route   DELETE api/real-estates/:id
// @desc    Soft delete a property
router.delete('/:id', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');
  await executeInTransaction(async (session) => {
    const query = RealEstate.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null });
    const property = session && typeof query.session === 'function' ? await query.session(session) : await query;
    if (!property) {
      throw new NotFoundError('Property not found');
    }
    if (property.linkedPurchaseExpenditureId) {
      await reverseIncomeExpenditure(property.linkedPurchaseExpenditureId, req.effectiveUserId, session);
    }
    if (property.linkedSaleExpenditureId) {
      await reverseIncomeExpenditure(property.linkedSaleExpenditureId, req.effectiveUserId, session);
    }
    await property.softDelete(session);
  }, { userId: req.effectiveUserId, acquireLedgerLock: true });
  invalidatePortfolioCache(req.effectiveUserId);
  res.json({ msg: 'Property deleted successfully' });
}));

// @route   POST api/real-estates/:id/restore
// @desc    Restore a soft-deleted property
router.post('/:id/restore', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');
  const property = await RealEstate.findOne({ _id: id, user: req.effectiveUserId, deletedAt: { $ne: null } });
  if (!property) {
    throw new NotFoundError('Soft-deleted property not found');
  }
  await property.restore();
  invalidatePortfolioCache(req.effectiveUserId);
  res.json({ msg: 'Property restored successfully', property });
}));

module.exports = router;
