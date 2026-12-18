// backend/routes/analytics.js
const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { getValidated } = require('../utils/requestHelpers');
const {
  rangeQuerySchema,
  comparisonsQuerySchema,
  monthsQuerySchema,
  fireSimulateBodySchema,
} = require('../validationSchemas/analyticsSchemas');
const {
  getNetWorthBreakdownAnalytics,
  getComparisonsAnalytics,
  getBenchmarksAndTwrAnalytics,
  simulateFireAnalytics,
  getIncomeMixAnalytics,
  getAnomaliesAnalytics,
} = require('../services/financialAnalyticsService');

// All /api/analytics/* routes are authenticated, tenant-scoped via req.effectiveUserId,
// and read-only / pure simulation (Viewers permitted).
router.use(auth);

router.get(
  '/net-worth-breakdown',
  validate({ query: rangeQuerySchema }),
  asyncHandler(async (req, res) => {
    const query = getValidated(req, 'query');
    const range = query.range || '90d';
    const data = await getNetWorthBreakdownAnalytics(req.effectiveUserId, range);
    res.json(data);
  })
);

router.get(
  '/comparisons',
  validate({ query: comparisonsQuerySchema }),
  asyncHandler(async (req, res) => {
    const query = getValidated(req, 'query');
    const period = query.period || 'mom';
    const data = await getComparisonsAnalytics(req.effectiveUserId, period);
    res.json(data);
  })
);

router.get(
  '/benchmarks',
  validate({ query: rangeQuerySchema }),
  asyncHandler(async (req, res) => {
    const query = getValidated(req, 'query');
    const range = query.range || '90d';
    const data = await getBenchmarksAndTwrAnalytics(req.effectiveUserId, range);
    res.json(data);
  })
);

router.post(
  '/fire-simulate',
  validate({ body: fireSimulateBodySchema }),
  asyncHandler(async (req, res) => {
    const body = getValidated(req, 'body');
    const data = await simulateFireAnalytics(req.effectiveUserId, body || {});
    res.json(data);
  })
);

router.get(
  '/income-mix',
  validate({ query: monthsQuerySchema }),
  asyncHandler(async (req, res) => {
    const query = getValidated(req, 'query');
    const months = query.months || 12;
    const data = await getIncomeMixAnalytics(req.effectiveUserId, months);
    res.json(data);
  })
);

router.get(
  '/anomalies',
  validate({ query: monthsQuerySchema }),
  asyncHandler(async (req, res) => {
    const query = getValidated(req, 'query');
    const months = query.months || 12;
    const data = await getAnomaliesAnalytics(req.effectiveUserId, months);
    res.json(data);
  })
);

module.exports = router;
