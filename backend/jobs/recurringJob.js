// backend/jobs/recurringJob.js
const cron = require('node-cron');
const Expenditure = require('../models/Expenditure');
const { detectRecurring } = require('../utils/recurringDetector');
const { logger } = require('../utils/logger');

let recurringTask = null;

/**
 * Runs the recurring detection scan across active users who created/modified expenditures in the last 90 days.
 */
async function runDailyRecurringScan() {
  logger.info({ module: 'recurringJob' }, 'Starting daily recurring expense detection scan');
  try {
    const cutoffDate = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const activeUserIds = await Expenditure.distinct('user', {
      date: { $gte: cutoffDate },
      deletedAt: null,
    });

    logger.info({ module: 'recurringJob', activeUserCount: activeUserIds.length }, 'Found active users for recurring scan');

    let totalSuggestionsGenerated = 0;
    for (const userId of activeUserIds) {
      try {
        const suggestions = await detectRecurring(userId);
        totalSuggestionsGenerated += suggestions.length;
      } catch (userErr) {
        logger.error({ module: 'recurringJob', userId: String(userId), err: userErr }, 'Error processing user recurring scan');
      }
    }

    logger.info(
      { module: 'recurringJob', totalSuggestionsGenerated },
      'Completed daily recurring scan'
    );
    return totalSuggestionsGenerated;
  } catch (err) {
    logger.error({ module: 'recurringJob', err }, 'Failed to execute recurring expense scan');
    return 0;
  }
}

/**
 * Initializes the daily cron job at 2:00 AM.
 * In production/server mode, this executes the combined daily maintenance tasks.
 * Also schedules a non-blocking startup catch-up scan to process any payouts or recurring
 * checks that were due while the server was asleep, offline, or stopped.
 */
function initRecurringCron() {
  if (process.env.NODE_ENV === 'test') {
    return null; // Skip scheduling during automated test runs
  }

  // 0 2 * * * = Every day at 02:00 AM
  const { runDailyMaintenance } = require('./dailyMaintenanceJob');
  recurringTask = cron.schedule('0 2 * * *', async () => {
    await runDailyMaintenance();
  });

  logger.info({ module: 'recurringJob', schedule: '0 2 * * *' }, 'Scheduled daily maintenance cron job');

  // Run startup catch-up scan after a short delay so any missed payouts while offline are caught immediately
  setTimeout(async () => {
    try {
      logger.info({ module: 'recurringJob' }, 'Running startup maintenance catch-up scan');
      await runDailyMaintenance();
    } catch (startupErr) {
      logger.error({ module: 'recurringJob', err: startupErr }, 'Error during startup maintenance catch-up');
    }
  }, 3000);

  return recurringTask;
}

/**
 * Stops the scheduled cron job.
 */
function stopRecurringCron() {
  if (recurringTask) {
    recurringTask.stop();
    recurringTask = null;
  }
}

module.exports = {
  initRecurringCron,
  stopRecurringCron,
  runDailyRecurringScan,
};
