// backend/routes/jobs.js
const express = require('express');
const router = express.Router();
const cronAuth = require('../middleware/cronAuth');
const { assertNotMaintenanceReadOnly } = require('../middleware/maintenanceMode');
const asyncHandler = require('../utils/asyncHandler');
const { runDailyForexRevaluation } = require('../jobs/forexRevaluationJob');
const { runDailyMaintenance } = require('../jobs/dailyMaintenanceJob');
const { syncBenchmarks } = require('../services/benchmarkService');
const { syncStaleStockHistories } = require('../services/stockHistoryService');
const { logger } = require('../utils/logger');

// @route   GET api/jobs/daily-maintenance
// @desc    Trigger combined 02:00 AM daily maintenance (recurring detection + certificate payouts) (Vercel Cron)
// @access  Cron Authenticated (x-cron-secret or Authorization: Bearer <secret>)
router.get('/daily-maintenance', cronAuth, asyncHandler(async (req, res) => {
  assertNotMaintenanceReadOnly('cron:daily-maintenance');
  const result = await runDailyMaintenance();
  res.json({
    success: true,
    message: 'Daily maintenance completed successfully',
    ...result,
  });
}));

// @route   GET api/jobs/forex-revaluation
// @desc    Trigger automated forex revaluation for all users (Vercel Cron)
// @access  Cron Authenticated (x-cron-secret or Authorization: Bearer <secret>)
router.get('/forex-revaluation', cronAuth, asyncHandler(async (req, res) => {
  assertNotMaintenanceReadOnly('cron:forex-revaluation');
  const result = await runDailyForexRevaluation();

  // Phase 4 (R8-1): Isolated benchmark sync — failure must never fail forex revaluation
  let benchmarkSync = null;
  try {
    benchmarkSync = await syncBenchmarks();
  } catch (err) {
    logger.warn({ module: 'jobs', err: err.message }, 'Isolated benchmark sync failed during forex-revaluation cron');
    benchmarkSync = { skipped: false, syncedSymbols: [], errors: [{ message: err.message }] };
  }

  // Phase 5b (R10-2): Bounded <=20-ticker isolated stock history sync — failure must never fail forex revaluation
  let stockHistorySync = null;
  try {
    stockHistorySync = await syncStaleStockHistories({ maxTickers: 20 });
  } catch (err) {
    logger.warn({ module: 'jobs', err: err.message }, 'Isolated stock history sync failed during forex-revaluation cron');
    stockHistorySync = { skipped: false, syncedCount: 0, syncedTickers: [], error: err.message };
  }

  res.json({
    success: true,
    message: 'Forex revaluation completed successfully',
    ...result,
    benchmarkSync,
    stockHistorySync,
  });
}));

module.exports = router;
