// backend/routes/dashboard.js
const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const asyncHandler = require('../utils/asyncHandler');
const { getValidated } = require('../utils/requestHelpers');
const { getDashboardSummary } = require('../services/dashboardSummaryService');
const { getNetWorthHistory } = require('../services/netWorthSnapshotService');
const { getCashFlowRunway } = require('../services/cashFlowRunwayService');
const {
  netWorthHistoryQuerySchema,
  cashFlowRunwayQuerySchema,
} = require('../validationSchemas/dashboardSchemas');

// @route   GET /api/dashboard/summary
// @desc    Consolidated Dashboard summary snapshot (canonical Net Worth, portfolio, cards, budgets, lending, savings/forex)
// @access  Private (supports owners and delegated viewer sessions via req.effectiveUserId)
router.get(
  '/summary',
  auth,
  asyncHandler(async (req, res) => {
    const userId = req.effectiveUserId || req.user.id;
    const data = await getDashboardSummary(userId);
    res.json({
      success: true,
      data,
    });
  })
);

// @route   GET /api/dashboard/net-worth-history
// @desc    Historical Net Worth snapshots & period delta (FEAT2-006)
// @access  Private
router.get(
  '/net-worth-history',
  auth,
  validate({ query: netWorthHistoryQuerySchema }),
  asyncHandler(async (req, res) => {
    const userId = req.effectiveUserId || req.user.id;
    const { range } = getValidated(req, 'query');
    const data = await getNetWorthHistory(userId, range);
    res.json({
      success: true,
      data,
    });
  })
);

// @route   GET /api/dashboard/cash-flow-runway
// @desc    30-day or 90-day Cash Flow Runway projection (FEAT2-006)
// @access  Private
router.get(
  '/cash-flow-runway',
  auth,
  validate({ query: cashFlowRunwayQuerySchema }),
  asyncHandler(async (req, res) => {
    const userId = req.effectiveUserId || req.user.id;
    const { days } = getValidated(req, 'query');
    const data = await getCashFlowRunway(userId, days);
    res.json({
      success: true,
      data,
    });
  })
);

module.exports = router;
