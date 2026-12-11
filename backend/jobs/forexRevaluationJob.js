// backend/jobs/forexRevaluationJob.js
const Currency = require('../models/Currency');
const ForexRateHistory = require('../models/ForexRateHistory');
const { fetchLatestRates, revalueCurrencyHolding } = require('../utils/forexRevaluation');
const { invalidatePortfolioCache } = require('../utils/portfolioService');
const { logger } = require('../utils/logger');

/**
 * Runs the daily forex revaluation across all users with active currency holdings.
 * Stores a single consolidated snapshot in ForexRateHistory at UTC midnight.
 *
 * @returns {Promise<Object>} Execution summary
 */
async function runDailyForexRevaluation() {
  logger.info({ module: 'forexRevaluationJob' }, 'Starting daily forex revaluation run');

  try {
    const activeUserIds = await Currency.distinct('user', { deletedAt: null });
    logger.info({ module: 'forexRevaluationJob', userCount: activeUserIds.length }, 'Found users with active currency holdings');

    const { rates, rateSource, isStale } = await fetchLatestRates();
    let totalHoldingsUpdated = 0;

    for (const userId of activeUserIds) {
      try {
        const userHoldings = await Currency.find({ user: userId, deletedAt: null });
        for (const holding of userHoldings) {
          revalueCurrencyHolding(holding, rates, { rateSource, isStale });
          await holding.save();
          totalHoldingsUpdated++;
        }
        invalidatePortfolioCache(userId);
      } catch (userErr) {
        logger.error({ module: 'forexRevaluationJob', userId: String(userId), err: userErr }, 'Error processing user forex revaluation');
      }
    }

    // Persist a single consolidated UTC midnight snapshot
    if (Object.keys(rates).length > 0) {
      const utcMidnight = new Date();
      utcMidnight.setUTCHours(0, 0, 0, 0);

      const upsertFilter = { baseCurrency: 'EGP', date: utcMidnight };
      const upsertUpdate = {
        rates,
        source: rateSource,
        updatedAt: new Date(),
      };
      try {
        await ForexRateHistory.findOneAndUpdate(upsertFilter, upsertUpdate, {
          upsert: true,
          new: true,
          setDefaultsOnInsert: true,
        });
      } catch (upsertErr) {
        if (upsertErr.code === 11000 || upsertErr.codeName === 'DuplicateKey' || (upsertErr.message && upsertErr.message.includes('E11000'))) {
          await ForexRateHistory.findOneAndUpdate(upsertFilter, upsertUpdate, { new: true });
        } else {
          throw upsertErr;
        }
      }
      logger.info(
        { module: 'forexRevaluationJob', utcDate: utcMidnight.toISOString().split('T')[0], rateSource },
        'Stored daily forex rate snapshot'
      );
    }

    logger.info(
      {
        module: 'forexRevaluationJob',
        usersProcessed: activeUserIds.length,
        holdingsUpdated: totalHoldingsUpdated,
      },
      'Completed daily forex revaluation run'
    );

    return {
      success: true,
      usersProcessed: activeUserIds.length,
      holdingsUpdated: totalHoldingsUpdated,
      rateSource,
      isStale,
      rates,
    };
  } catch (err) {
    logger.error({ module: 'forexRevaluationJob', err }, 'Failed to execute forex revaluation');
    throw err;
  }
}

module.exports = {
  runDailyForexRevaluation,
};
