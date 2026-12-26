// backend/routes/smsIngest.js
const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const asyncHandler = require('../utils/asyncHandler');
const { getValidated } = require('../utils/requestHelpers');
const {
  smsIngestRateLimiter,
  authenticateSmsIngestToken,
} = require('../middleware/smsIngestAuth');
const {
  receiveSmsSchema,
  listPendingSmsQuerySchema,
  approvePendingSmsSchema,
  pendingSmsParamsSchema,
} = require('../validationSchemas/smsIngestSchemas');
const smsIngestService = require('../services/smsIngestService');

/**
 * @route   POST /api/sms-ingest/receive
 * @desc    Receive an incoming bank SMS or Android app notification from MacroDroid / Tasker
 * @access  Scoped X-SMS-Ingest-Token only
 */
router.post(
  '/receive',
  smsIngestRateLimiter,
  authenticateSmsIngestToken,
  validate({ body: receiveSmsSchema }),
  asyncHandler(async (req, res) => {
    const payload = getValidated(req, 'body');
    const result = await smsIngestService.ingestMessage({
      userId: req.smsIngestUser.id,
      payload,
      requestId: req.requestId || null,
    });
    const statusCode = result.status === 'queued' ? 201 : 200;
    res.status(statusCode).json(result);
  })
);

/**
 * @route   GET /api/sms-ingest/token/status
 * @desc    Check whether the current user has an active SMS ingest token
 * @access  Private (JWT)
 */
router.get(
  '/token/status',
  auth,
  asyncHandler(async (req, res) => {
    const status = await smsIngestService.getIngestTokenStatus({
      userId: req.effectiveUserId,
    });
    res.json(status);
  })
);

/**
 * @route   POST /api/sms-ingest/token
 * @desc    Generate or rotate scoped SMS ingest token (returned once)
 * @access  Private (Manager/Admin)
 */
router.post(
  '/token',
  auth,
  asyncHandler(async (req, res) => {
    const result = await smsIngestService.generateIngestToken({
      userId: req.effectiveUserId,
      canModify: req.canModify,
      requestId: req.requestId || null,
    });
    res.status(201).json(result);
  })
);

/**
 * @route   DELETE /api/sms-ingest/token
 * @desc    Revoke the current user's SMS ingest token immediately
 * @access  Private (Manager/Admin)
 */
router.delete(
  '/token',
  auth,
  asyncHandler(async (req, res) => {
    const result = await smsIngestService.revokeIngestToken({
      userId: req.effectiveUserId,
      canModify: req.canModify,
      requestId: req.requestId || null,
    });
    res.json(result);
  })
);

/**
 * @route   GET /api/sms-ingest/pending
 * @desc    List captured SMS / notification transactions for review
 * @access  Private (JWT)
 */
router.get(
  '/pending',
  auth,
  validate({ query: listPendingSmsQuerySchema }),
  asyncHandler(async (req, res) => {
    const { status, limit } = getValidated(req, 'query');
    const items = await smsIngestService.listPending({
      userId: req.effectiveUserId,
      status,
      limit,
    });
    res.json({ items });
  })
);

/**
 * @route   GET /api/sms-ingest/pending/count
 * @desc    Return unread count of pending SMS transactions
 * @access  Private (JWT)
 */
router.get(
  '/pending/count',
  auth,
  asyncHandler(async (req, res) => {
    const result = await smsIngestService.getPendingCount({
      userId: req.effectiveUserId,
    });
    res.json(result);
  })
);

/**
 * @route   POST /api/sms-ingest/pending/:id/approve
 * @desc    Approve a pending SMS item and atomically log to CreditCard or Expenditure
 * @access  Private (Manager/Admin)
 */
router.post(
  '/pending/:id/approve',
  auth,
  validate({ params: pendingSmsParamsSchema, body: approvePendingSmsSchema }),
  asyncHandler(async (req, res) => {
    const { id } = getValidated(req, 'params');
    const data = getValidated(req, 'body');
    const result = await smsIngestService.approvePending({
      userId: req.effectiveUserId,
      id,
      data,
      userRole: req.user?.role || 'manager',
      canModify: req.canModify,
      requestId: req.requestId || null,
    });
    res.status(200).json(result);
  })
);

/**
 * @route   POST /api/sms-ingest/pending/:id/dismiss
 * @desc    Dismiss a pending SMS item and clear rawBody
 * @access  Private (Manager/Admin)
 */
router.post(
  '/pending/:id/dismiss',
  auth,
  validate({ params: pendingSmsParamsSchema }),
  asyncHandler(async (req, res) => {
    const { id } = getValidated(req, 'params');
    const result = await smsIngestService.dismissPending({
      userId: req.effectiveUserId,
      id,
      canModify: req.canModify,
      requestId: req.requestId || null,
    });
    res.status(200).json({ pending: result });
  })
);

module.exports = router;
