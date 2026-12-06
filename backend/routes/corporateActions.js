// backend/routes/corporateActions.js
const express = require('express');
const router = express.Router();
const CorporateAction = require('../models/CorporateAction');
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const idempotency = require('../middleware/idempotency');
const asyncHandler = require('../utils/asyncHandler');
const { executeInTransaction } = require('../utils/ledgerHelpers');
const { NotFoundError, ForbiddenError } = require('../utils/errors');
const { getValidated } = require('../utils/requestHelpers');
const { invalidatePortfolioCache } = require('../utils/portfolioService');
const {
  createCorporateActionSchema,
  queryCorporateActionSchema,
  paramsSchema,
} = require('../validationSchemas/corporateActionSchemas');

// @route   GET /api/corporate-actions
// @desc    List all corporate actions for current user
router.get(
  '/',
  auth,
  validate({ query: queryCorporateActionSchema }),
  asyncHandler(async (req, res) => {
    const { page, limit, stockCode, broker, type } = getValidated(req, 'query');
    const skip = (page - 1) * limit;

    const query = { user: req.effectiveUserId, deletedAt: null };
    if (stockCode) query.stockCode = stockCode.toUpperCase().trim();
    if (broker) query.broker = broker;
    if (type) query.type = type;

    const [actions, total] = await Promise.all([
      CorporateAction.find(query)
        .sort({ effectiveDate: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit),
      CorporateAction.countDocuments(query),
    ]);

    res.json({
      data: actions,
      totalPages: Math.ceil(total / limit),
      currentPage: page,
      totalCount: total,
    });
  })
);

// @route   POST /api/corporate-actions
// @desc    Create a new corporate action
router.post(
  '/',
  auth,
  validate({ body: createCorporateActionSchema }),
  idempotency,
  asyncHandler(async (req, res) => {
    if (!req.canModify) {
      throw new ForbiddenError('Viewers have read-only access');
    }
    const validatedBody = getValidated(req, 'body');

    const corporateAction = await executeInTransaction(async (session) => {
      const doc = new CorporateAction({
        user: req.effectiveUserId,
        stockCode: validatedBody.stockCode.toUpperCase().trim(),
        broker: validatedBody.broker,
        type: validatedBody.type,
        ratio: validatedBody.ratio,
        effectiveDate: new Date(validatedBody.effectiveDate),
        notes: validatedBody.notes || '',
        appliedDynamically: true,
      });

      await doc.save({ session });
      if (res.locals.completeIdempotency) {
        await res.locals.completeIdempotency(session, 201, doc);
      }
      return doc;
    }, { userId: req.effectiveUserId, acquireLedgerLock: false });

    invalidatePortfolioCache(req.effectiveUserId);

    res.status(201).json(corporateAction);
  })
);

// @route   DELETE /api/corporate-actions/:id
// @desc    Soft delete a corporate action and invalidate cache
router.delete(
  '/:id',
  auth,
  validate({ params: paramsSchema }),
  asyncHandler(async (req, res) => {
    if (!req.canModify) {
      throw new ForbiddenError('Viewers have read-only access');
    }
    const { id } = getValidated(req, 'params');

    const action = await CorporateAction.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null });
    if (!action) {
      throw new NotFoundError('Corporate action not found');
    }

    await action.softDelete();
    invalidatePortfolioCache(req.effectiveUserId);

    res.json({ msg: 'Corporate action deleted successfully' });
  })
);

module.exports = router;
