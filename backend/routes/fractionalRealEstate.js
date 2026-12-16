// backend/routes/fractionalRealEstate.js
const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const idempotency = require('../middleware/idempotency');
const asyncHandler = require('../utils/asyncHandler');
const { getValidated } = require('../utils/requestHelpers');
const {
  fractionalParamsSchema,
  rentalParamsSchema,
  installmentParamsSchema,
  purchaseParamsSchema,
  exitParamsSchema,
  listQuerySchema,
  createFractionalSchema,
  updateFractionalSchema,
  addRentalSchema,
  addPurchaseTrancheSchema,
  payInstallmentSchema,
  updateInstallmentSchema,
  recordExitSchema,
} = require('../validationSchemas/fractionalRealEstateSchemas');
const service = require('../services/fractionalRealEstateService');

// GET /api/fractional-real-estate
router.get(
  '/',
  auth,
  validate({ query: listQuerySchema }),
  asyncHandler(async (req, res) => {
    const query = getValidated(req, 'query');
    const data = await service.listFractionalProperties(req.effectiveUserId, query);
    res.json({ success: true, data });
  })
);

// GET /api/fractional-real-estate/:id
router.get(
  '/:id',
  auth,
  validate({ params: fractionalParamsSchema }),
  asyncHandler(async (req, res) => {
    const { id } = getValidated(req, 'params');
    const data = await service.getFractionalPropertyById(req.effectiveUserId, id);
    res.json({ success: true, data });
  })
);

// POST /api/fractional-real-estate
router.post(
  '/',
  auth,
  idempotency,
  validate({ body: createFractionalSchema }),
  asyncHandler(async (req, res) => {
    const body = getValidated(req, 'body');
    const data = await service.createFractionalProperty({
      userId: req.effectiveUserId,
      data: body,
      canModify: req.canModify,
      onBeforeCommit: res.locals.completeIdempotency
        ? (session, result) => res.locals.completeIdempotency(session, 201, { success: true, data: result })
        : null,
    });
    res.status(201).json({ success: true, data });
  })
);

// PUT /api/fractional-real-estate/:id
router.put(
  '/:id',
  auth,
  validate({ params: fractionalParamsSchema, body: updateFractionalSchema }),
  asyncHandler(async (req, res) => {
    const { id } = getValidated(req, 'params');
    const body = getValidated(req, 'body');
    const data = await service.updateFractionalProperty({
      userId: req.effectiveUserId,
      id,
      data: body,
      canModify: req.canModify,
    });
    res.json({ success: true, data });
  })
);

// DELETE /api/fractional-real-estate/:id
router.delete(
  '/:id',
  auth,
  validate({ params: fractionalParamsSchema }),
  asyncHandler(async (req, res) => {
    const { id } = getValidated(req, 'params');
    const data = await service.deleteFractionalProperty({
      userId: req.effectiveUserId,
      id,
      canModify: req.canModify,
    });
    res.json({ success: true, data });
  })
);

// POST /api/fractional-real-estate/:id/rentals
router.post(
  '/:id/rentals',
  auth,
  idempotency,
  validate({ params: fractionalParamsSchema, body: addRentalSchema }),
  asyncHandler(async (req, res) => {
    const { id } = getValidated(req, 'params');
    const body = getValidated(req, 'body');
    const data = await service.addRentalPayout({
      userId: req.effectiveUserId,
      id,
      data: body,
      canModify: req.canModify,
      onBeforeCommit: res.locals.completeIdempotency
        ? (session, result) => res.locals.completeIdempotency(session, 201, { success: true, data: result })
        : null,
    });
    res.status(201).json({ success: true, data });
  })
);

// DELETE /api/fractional-real-estate/:id/rentals/:rentalId
router.delete(
  '/:id/rentals/:rentalId',
  auth,
  validate({ params: rentalParamsSchema }),
  asyncHandler(async (req, res) => {
    const { id, rentalId } = getValidated(req, 'params');
    const data = await service.deleteRentalPayout({
      userId: req.effectiveUserId,
      id,
      rentalId,
      canModify: req.canModify,
    });
    res.json({ success: true, data });
  })
);

// POST /api/fractional-real-estate/:id/purchases
router.post(
  '/:id/purchases',
  auth,
  idempotency,
  validate({ params: fractionalParamsSchema, body: addPurchaseTrancheSchema }),
  asyncHandler(async (req, res) => {
    const { id } = getValidated(req, 'params');
    const body = getValidated(req, 'body');
    const data = await service.addPurchaseTranche({
      userId: req.effectiveUserId,
      id,
      data: body,
      canModify: req.canModify,
      onBeforeCommit: res.locals.completeIdempotency
        ? (session, result) => res.locals.completeIdempotency(session, 201, { success: true, data: result })
        : null,
    });
    res.status(201).json({ success: true, data });
  })
);

// DELETE /api/fractional-real-estate/:id/purchases/:purchaseId
router.delete(
  '/:id/purchases/:purchaseId',
  auth,
  validate({ params: purchaseParamsSchema }),
  asyncHandler(async (req, res) => {
    const { id, purchaseId } = getValidated(req, 'params');
    const data = await service.deletePurchaseTranche({
      userId: req.effectiveUserId,
      id,
      purchaseId,
      canModify: req.canModify,
    });
    res.json({ success: true, data });
  })
);

// DELETE /api/fractional-real-estate/:id/exits/:exitId
router.delete(
  '/:id/exits/:exitId',
  auth,
  validate({ params: exitParamsSchema }),
  asyncHandler(async (req, res) => {
    const { id, exitId } = getValidated(req, 'params');
    const data = await service.deleteExit({
      userId: req.effectiveUserId,
      id,
      exitId,
      canModify: req.canModify,
    });
    res.json({ success: true, data });
  })
);

// POST /api/fractional-real-estate/:id/installments/:installmentId/pay
router.post(
  '/:id/installments/:installmentId/pay',
  auth,
  idempotency,
  validate({ params: installmentParamsSchema, body: payInstallmentSchema }),
  asyncHandler(async (req, res) => {
    const { id, installmentId } = getValidated(req, 'params');
    const body = getValidated(req, 'body');
    const data = await service.payInstallment({
      userId: req.effectiveUserId,
      id,
      installmentId,
      data: body,
      canModify: req.canModify,
      onBeforeCommit: res.locals.completeIdempotency
        ? (session, result) => res.locals.completeIdempotency(session, 200, { success: true, data: result })
        : null,
    });
    res.json({ success: true, data });
  })
);

// PUT /api/fractional-real-estate/:id/installments/:installmentId
router.put(
  '/:id/installments/:installmentId',
  auth,
  validate({ params: installmentParamsSchema, body: updateInstallmentSchema }),
  asyncHandler(async (req, res) => {
    const { id, installmentId } = getValidated(req, 'params');
    const body = getValidated(req, 'body');
    const data = await service.updateInstallment({
      userId: req.effectiveUserId,
      id,
      installmentId,
      data: body,
      canModify: req.canModify,
    });
    res.json({ success: true, data });
  })
);

// POST /api/fractional-real-estate/:id/exits
router.post(
  '/:id/exits',
  auth,
  idempotency,
  validate({ params: fractionalParamsSchema, body: recordExitSchema }),
  asyncHandler(async (req, res) => {
    const { id } = getValidated(req, 'params');
    const body = getValidated(req, 'body');
    const data = await service.recordExit({
      userId: req.effectiveUserId,
      id,
      data: body,
      canModify: req.canModify,
      onBeforeCommit: res.locals.completeIdempotency
        ? (session, result) => res.locals.completeIdempotency(session, 201, { success: true, data: result })
        : null,
    });
    res.status(201).json({ success: true, data });
  })
);

module.exports = router;
