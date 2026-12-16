// backend/routes/bankAccounts.js
const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const idempotency = require('../middleware/idempotency');
const asyncHandler = require('../utils/asyncHandler');
const { getValidated } = require('../utils/requestHelpers');
const {
  bankAccountParamsSchema,
  listBankAccountsQuerySchema,
  createBankAccountSchema,
  updateBankAccountSchema,
} = require('../validationSchemas/bankAccountSchemas');
const {
  listAccounts,
  getAccountById,
  createAccount,
  updateAccount,
  deleteAccount,
} = require('../services/bankAccountService');

// GET /api/bank-accounts
router.get(
  '/',
  auth,
  validate({ query: listBankAccountsQuerySchema }),
  asyncHandler(async (req, res) => {
    const query = getValidated(req, 'query');
    const accounts = await listAccounts({ userId: req.effectiveUserId, query });
    res.json({ success: true, data: accounts });
  })
);

// GET /api/bank-accounts/:id
router.get(
  '/:id',
  auth,
  validate({ params: bankAccountParamsSchema }),
  asyncHandler(async (req, res) => {
    const { id } = getValidated(req, 'params');
    const account = await getAccountById({ userId: req.effectiveUserId, id });
    res.json({ success: true, data: account });
  })
);

// POST /api/bank-accounts
router.post(
  '/',
  auth,
  idempotency,
  validate({ body: createBankAccountSchema }),
  asyncHandler(async (req, res) => {
    const body = getValidated(req, 'body');
    const account = await createAccount({
      userId: req.effectiveUserId,
      data: body,
      canModify: req.canModify,
    });
    res.status(201).json({ success: true, data: account });
  })
);

// PUT /api/bank-accounts/:id
router.put(
  '/:id',
  auth,
  validate({ params: bankAccountParamsSchema, body: updateBankAccountSchema }),
  asyncHandler(async (req, res) => {
    const { id } = getValidated(req, 'params');
    const body = getValidated(req, 'body');
    const account = await updateAccount({
      userId: req.effectiveUserId,
      id,
      data: body,
      canModify: req.canModify,
    });
    res.json({ success: true, data: account });
  })
);

// DELETE /api/bank-accounts/:id
router.delete(
  '/:id',
  auth,
  validate({ params: bankAccountParamsSchema }),
  asyncHandler(async (req, res) => {
    const { id } = getValidated(req, 'params');
    const result = await deleteAccount({
      userId: req.effectiveUserId,
      id,
      canModify: req.canModify,
    });
    res.json({ success: true, ...result });
  })
);

module.exports = router;
