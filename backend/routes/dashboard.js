// backend/routes/dashboard.js
const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const asyncHandler = require('../utils/asyncHandler');
const { getDashboardSummary } = require('../services/dashboardSummaryService');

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

module.exports = router;
