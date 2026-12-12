// backend/routes/goals.js
const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const idempotency = require('../middleware/idempotency');
const asyncHandler = require('../utils/asyncHandler');
const {
  goalParamsSchema,
  createGoalSchema,
  updateGoalSchema,
  contributeGoalSchema,
} = require('../validationSchemas/goalSchemas');
const {
  listGoals,
  createGoal,
  updateGoal,
  contributeToGoal,
  deleteGoal,
} = require('../services/goalService');

// GET /api/goals
router.get(
  '/',
  auth,
  asyncHandler(async (req, res) => {
    const data = await listGoals(req.effectiveUserId);
    res.json({ success: true, data });
  })
);

// POST /api/goals
router.post(
  '/',
  auth,
  idempotency,
  validate({ body: createGoalSchema }),
  asyncHandler(async (req, res) => {
    const goal = await createGoal({
      userId: req.effectiveUserId,
      data: req.body,
      canModify: req.canModify,
    });
    res.status(201).json({ success: true, data: goal });
  })
);

// PUT /api/goals/:id
router.put(
  '/:id',
  auth,
  validate({ params: goalParamsSchema, body: updateGoalSchema }),
  asyncHandler(async (req, res) => {
    const goal = await updateGoal({
      userId: req.effectiveUserId,
      id: req.params.id,
      data: req.body,
      canModify: req.canModify,
    });
    res.json({ success: true, data: goal });
  })
);

// POST /api/goals/:id/contribute
router.post(
  '/:id/contribute',
  auth,
  idempotency,
  validate({ params: goalParamsSchema, body: contributeGoalSchema }),
  asyncHandler(async (req, res) => {
    const goal = await contributeToGoal({
      userId: req.effectiveUserId,
      id: req.params.id,
      amount: req.body.amount,
      canModify: req.canModify,
    });
    res.json({ success: true, data: goal });
  })
);

// DELETE /api/goals/:id
router.delete(
  '/:id',
  auth,
  validate({ params: goalParamsSchema }),
  asyncHandler(async (req, res) => {
    const result = await deleteGoal({
      userId: req.effectiveUserId,
      id: req.params.id,
      canModify: req.canModify,
    });
    res.json({ success: true, data: result });
  })
);

module.exports = router;
