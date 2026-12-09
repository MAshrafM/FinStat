// backend/routes/reports.js
const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const asyncHandler = require('../utils/asyncHandler');
const { getValidated } = require('../utils/requestHelpers');
const {
  comprehensiveReportQuerySchema,
  taxSummaryQuerySchema,
} = require('../validationSchemas/reportSchemas');
const { generateComprehensiveReport } = require('../services/comprehensiveReportService');
const { generateTaxSummaryReport } = require('../services/taxSummaryReportService');

/**
 * Validates report query params with Zod while returning both standard FinStat envelope
 * fields (`success`, `message`, `msg`, `errors`) and the legacy `error` string expected by report callers.
 */
function validateReportQuery(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      const errors = result.error.issues.map((issue) => ({
        field: issue.path.join('.') || 'query',
        message: issue.message,
        location: 'query',
      }));
      const firstMsg = errors[0]?.message || 'Validation failed';
      return res.status(400).json({
        success: false,
        error: firstMsg,
        message: 'Validation failed',
        msg: 'Validation failed',
        errors,
      });
    }
    req.validatedData = { ...(req.validatedData || {}), query: result.data };
    return next();
  };
}

// @route   GET /api/reports/comprehensive
// @desc    Generate consolidated multi-module financial report for date range
// @access  Private
router.get(
  '/comprehensive',
  auth,
  validateReportQuery(comprehensiveReportQuerySchema),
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
  validateReportQuery(taxSummaryQuerySchema),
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
