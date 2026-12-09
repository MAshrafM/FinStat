// backend/routes/reports.js
const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const asyncHandler = require('../utils/asyncHandler');
const { getValidated } = require('../utils/requestHelpers');
const {
  comprehensiveReportQuerySchema,
  taxSummaryQuerySchema,
} = require('../validationSchemas/reportSchemas');
const { generateComprehensiveReport } = require('../services/comprehensiveReportService');
const { generateTaxSummaryReport } = require('../services/taxSummaryReportService');

// @route   GET /api/reports/comprehensive
// @desc    Generate consolidated multi-module financial report for date range
// @access  Private
router.get(
  '/comprehensive',
  auth,
  validate({ query: comprehensiveReportQuerySchema }),
  asyncHandler(async (req, res) => {
    const userId = req.effectiveUserId || req.user.id;
    const { startYear, endYear } = getValidated(req, 'query');

    const report = await generateComprehensiveReport(userId, {
      startYear,
      endYear,
    });

    res.json(report);
  })
);

// @route   GET /api/reports/tax-summary
// @desc    Generate annual statutory Egyptian tax summary report
// @access  Private
router.get(
  '/tax-summary',
  auth,
  validate({ query: taxSummaryQuerySchema }),
  asyncHandler(async (req, res) => {
    const userId = req.effectiveUserId || req.user.id;
    const { year } = getValidated(req, 'query');

    const taxReport = await generateTaxSummaryReport(userId, year);

    res.json(taxReport);
  })
);

// Preserve legacy `error` field alongside standard error envelope for report validation/service errors
router.use((err, req, res, next) => {
  if (err && err.statusCode && err.statusCode < 500) {
    const firstErrMsg = Array.isArray(err.errors) && err.errors[0]?.message ? err.errors[0].message : err.message;
    return res.status(err.statusCode).json({
      success: false,
      error: firstErrMsg,
      message: err.message,
      msg: err.message,
      errors: err.errors || [{ field: 'general', message: err.message }],
      statusCode: err.statusCode,
    });
  }
  return next(err);
});

module.exports = router;
