// backend/jobs/dailyMaintenanceJob.js
const { runDailyRecurringScan } = require('./recurringJob');
const { runDailyCertificatePayouts } = require('./certificatePayoutJob');
const { runDailyNetWorthSnapshots } = require('../services/netWorthSnapshotService');
const { runAutoPayCreditCardBills } = require('../services/ledgerService');
const { logger } = require('../utils/logger');

/**
 * Executes all 02:00 AM daily maintenance tasks in sequence:
 * 1. Scans expenditures and updates recurring expense suggestions.
 * 2. Checks active certificates and settles due interest payouts into Bank accounts.
 *
 * Designed to run under a single Vercel Cron invocation (0 2 * * *) to strictly
 * comply with Vercel Hobby plan's 2-cron-job limitation.
 *
 * @param {Date|string} [asOfDate=new Date()]
 * @returns {Promise<{ success: boolean, timestamp: string, recurring: Object, certificatePayouts: Object }>}
 */
async function runDailyMaintenance(asOfDate = new Date()) {
  const runTimestamp = new Date(asOfDate);
  logger.info({ module: 'dailyMaintenanceJob', timestamp: runTimestamp.toISOString() }, 'Starting combined daily maintenance run');

  // 1. Run Recurring Expense Detection
  const recurringResult = { processed: 0, error: null };
  try {
    const scanCount = await runDailyRecurringScan();
    recurringResult.processed = typeof scanCount === 'number' ? scanCount : 0;
  } catch (err) {
    logger.error({ module: 'dailyMaintenanceJob', err }, 'Error during recurring scan');
    recurringResult.error = err.message;
  }

  // 2. Run Certificate Interest Payouts
  let certificateResult = { processedCount: 0, totalDisbursedEgp: 0, payouts: [], errors: [] };
  try {
    certificateResult = await runDailyCertificatePayouts(runTimestamp);
  } catch (err) {
    logger.error({ module: 'dailyMaintenanceJob', err }, 'Error during certificate payouts');
    certificateResult.errors.push({ fatal: err.message });
  }

  // 3. Capture Daily Net Worth Snapshots (FEAT2-006)
  let netWorthSnapshotResult = { processedCount: 0, errorCount: 0, snapshotDate: null };
  try {
    netWorthSnapshotResult = await runDailyNetWorthSnapshots(runTimestamp);
  } catch (err) {
    logger.error({ module: 'dailyMaintenanceJob', err }, 'Error during daily net worth snapshots');
    netWorthSnapshotResult.errorCount += 1;
  }

  // 4. Auto-bridge due Credit Card Recurring Bills
  let recurringAutoPayResult = { processedCount: 0, errors: [] };
  try {
    recurringAutoPayResult = await runAutoPayCreditCardBills(runTimestamp);
  } catch (err) {
    logger.error({ module: 'dailyMaintenanceJob', err }, 'Error during recurring credit card auto-pay');
    recurringAutoPayResult.errors.push({ fatal: err.message });
  }

  logger.info(
    {
      module: 'dailyMaintenanceJob',
      recurringProcessed: recurringResult.processed,
      certificatesProcessed: certificateResult.processedCount,
      certificateErrors: certificateResult.errors.length,
      netWorthSnapshotsProcessed: netWorthSnapshotResult.processedCount,
      netWorthSnapshotErrors: netWorthSnapshotResult.errorCount,
      recurringAutoPayProcessed: recurringAutoPayResult.processedCount,
      recurringAutoPayErrors: recurringAutoPayResult.errors.length,
    },
    'Finished combined daily maintenance run'
  );

  return {
    success: true,
    timestamp: runTimestamp.toISOString(),
    recurring: recurringResult,
    certificatePayouts: certificateResult,
    netWorthSnapshots: netWorthSnapshotResult,
    recurringAutoPay: recurringAutoPayResult,
  };
}

module.exports = {
  runDailyMaintenance,
};

