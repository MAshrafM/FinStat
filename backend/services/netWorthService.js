// backend/services/netWorthService.js
const mongoose = require('mongoose');
const Expenditure = require('../models/Expenditure');
const CardTransaction = require('../models/CardTransaction');
const NetWorthShadowMetric = require('../models/NetWorthShadowMetric');
const lendingService = require('./lendingService');
const { toPiastres, fromPiastres } = require('../utils/currencyUtils');
const { logger } = require('../utils/logger');

/**
 * Evaluates the USE_CANONICAL_NET_WORTH feature flag dynamically per call (AUD2-FUNC-002).
 * Defaults to false so production runs a 7-day shadow-read window before flipping.
 */
function isCanonicalNetWorthEnabled() {
  return process.env.USE_CANONICAL_NET_WORTH === 'true';
}

/**
 * Computes canonical Net Worth across all asset and liability classes in integer piastres (AUD2-FUNC-002):
 *   Net Worth = (Bank + Cash + Prepaid + BrokerCash) + Invested Market Values + Lending Receivables
 *               - (Credit Card Liabilities + Borrowed Loan Liabilities)
 *
 * Preserves negative/overdraft liquid balances (unlike legacy portfolioService which dropped <= 0).
 *
 * @param {string|mongoose.Types.ObjectId} effectiveUserId
 * @param {Object} [options]
 * @param {boolean} [options.forceRefresh=false]
 * @param {Array|null} [options.holdings=null] - Optional pre-fetched holdings from portfolioService.getAllHoldings
 * @param {number|null} [options.netBrokerCash=null] - Optional pre-fetched broker cash
 * @returns {Promise<Object>}
 */
async function computeCanonicalNetWorth(
  effectiveUserId,
  { forceRefresh = false, holdings = null, netBrokerCash = null } = {}
) {
  const userObjectId = new mongoose.Types.ObjectId(effectiveUserId);
  // Lazy require to avoid circular dependency with portfolioService
  const portfolioService = require('../utils/portfolioService');

  const expQuery = Expenditure.findOne({ user: userObjectId, deletedAt: null });
  const expSorted = expQuery && typeof expQuery.sort === 'function'
    ? expQuery.sort({ date: -1, _id: -1 })
    : expQuery;
  const expPromise = expSorted && typeof expSorted.lean === 'function'
    ? expSorted.lean()
    : Promise.resolve(expSorted || null);

  const [latestExpenditure, resolvedHoldings, resolvedBrokerCash, loansSummary, cardAgg] =
    await Promise.all([
      expPromise.catch(() => null),
      Array.isArray(holdings)
        ? Promise.resolve(holdings)
        : portfolioService.getAllHoldings(effectiveUserId, { forceRefresh }).catch(() => []),
      netBrokerCash !== null && netBrokerCash !== undefined
        ? Promise.resolve(Number(netBrokerCash) || 0)
        : portfolioService.getNetBrokerCash(effectiveUserId).catch(() => 0),
      lendingService.getSummaryAggregate(userObjectId).catch(() => ({ totalOutstanding: 0 })),
      CardTransaction.aggregate([
        {
          $match: {
            user: userObjectId,
            type: { $in: ['Purchase', 'Installment'] },
            status: { $in: ['Due', 'Partial'] },
            deletedAt: null,
          },
        },
        {
          $group: {
            _id: null,
            totalInPiastres: {
              $sum: {
                $max: [
                  0,
                  {
                    $subtract: [
                      {
                        $cond: [
                          { $gt: [{ $ifNull: ['$amountInPiastres', 0] }, 0] },
                          '$amountInPiastres',
                          { $round: [{ $multiply: [{ $ifNull: ['$amount', 0] }, 100] }, 0] },
                        ],
                      },
                      {
                        $cond: [
                          { $gt: [{ $ifNull: ['$paidAmountInPiastres', 0] }, 0] },
                          '$paidAmountInPiastres',
                          { $round: [{ $multiply: [{ $ifNull: ['$paidAmount', 0] }, 100] }, 0] },
                        ],
                      },
                    ],
                  },
                ],
              },
            },
          },
        },
      ]).catch(() => []),
    ]);

  // 1. Liquid cash balances (preserve negative/overdraft balances)
  const liquidBankInPiastres = latestExpenditure
    ? (latestExpenditure.runningBalancesInPiastres?.bank !== undefined
        ? Number(latestExpenditure.runningBalancesInPiastres.bank) || 0
        : toPiastres(latestExpenditure.runningBalances?.bank ?? latestExpenditure.bank ?? 0))
    : 0;
  const liquidCashInPiastres = latestExpenditure
    ? (latestExpenditure.runningBalancesInPiastres?.cash !== undefined
        ? Number(latestExpenditure.runningBalancesInPiastres.cash) || 0
        : toPiastres(latestExpenditure.runningBalances?.cash ?? latestExpenditure.cash ?? 0))
    : 0;
  const liquidPrepaidInPiastres = latestExpenditure
    ? (latestExpenditure.runningBalancesInPiastres?.prepaid !== undefined
        ? Number(latestExpenditure.runningBalancesInPiastres.prepaid) || 0
        : toPiastres(latestExpenditure.runningBalances?.prepaid ?? latestExpenditure.prepaid ?? 0))
    : 0;

  const brokerCashInPiastres = toPiastres(resolvedBrokerCash);
  const totalLiquidAssetsInPiastres =
    liquidBankInPiastres + liquidCashInPiastres + liquidPrepaidInPiastres + brokerCashInPiastres;

  // 2. Invested market values (strictly excluding assetType === 'Cash' to prevent double-counting)
  const safeHoldings = Array.isArray(resolvedHoldings) ? resolvedHoldings : [];
  const investedMarketValueInPiastres = safeHoldings
    .filter((h) => h && h.assetType !== 'Cash')
    .reduce((sum, h) => sum + toPiastres(h.currentValue || 0), 0);

  // 3. Lending receivables & borrowed loan liabilities (Loan schema is receivables-only; borrowed hook forward-compatible)
  const lendingReceivablesInPiastres = Math.round(Number(loansSummary?.totalOutstanding || 0));
  const borrowedLoanLiabilitiesInPiastres = Math.round(Number(loansSummary?.totalBorrowedLiabilities || 0));

  // 4. Credit card liabilities
  const creditCardLiabilitiesInPiastres =
    Array.isArray(cardAgg) && cardAgg.length > 0
      ? Math.max(0, Math.round(Number(cardAgg[0].totalInPiastres) || 0))
      : 0;

  const totalAssetsInPiastres =
    totalLiquidAssetsInPiastres + investedMarketValueInPiastres + lendingReceivablesInPiastres;
  const totalLiabilitiesInPiastres =
    creditCardLiabilitiesInPiastres + borrowedLoanLiabilitiesInPiastres;
  const netWorthInPiastres = totalAssetsInPiastres - totalLiabilitiesInPiastres;

  return {
    liquidBank: fromPiastres(liquidBankInPiastres),
    liquidCash: fromPiastres(liquidCashInPiastres),
    liquidPrepaid: fromPiastres(liquidPrepaidInPiastres),
    brokerCash: fromPiastres(brokerCashInPiastres),
    totalLiquidAssets: fromPiastres(totalLiquidAssetsInPiastres),
    investedMarketValue: fromPiastres(investedMarketValueInPiastres),
    lendingReceivables: fromPiastres(lendingReceivablesInPiastres),
    creditCardLiabilities: fromPiastres(creditCardLiabilitiesInPiastres),
    borrowedLoanLiabilities: fromPiastres(borrowedLoanLiabilitiesInPiastres),
    totalAssets: fromPiastres(totalAssetsInPiastres),
    totalLiabilities: fromPiastres(totalLiabilitiesInPiastres),
    netWorth: fromPiastres(netWorthInPiastres),
    netWorthInPiastres,
  };
}

/**
 * Persists privacy-safe shadow-read divergence metrics (counts + max delta in piastres only;
 * zero raw user balances or user IDs) and logs a structured pino warning when delta > 1 piastre.
 */
async function recordShadowComparison({ surface, legacyNetWorth, canonicalNetWorth }) {
  try {
    if (mongoose.connection.readyState !== 1) return;
    const legacyPiastres = toPiastres(legacyNetWorth || 0);
    const canonicalPiastres = toPiastres(canonicalNetWorth || 0);
    const deltaPiastres = Math.abs(canonicalPiastres - legacyPiastres);
    const diverged = deltaPiastres > 1;
    const dateBucket = new Date().toISOString().slice(0, 10);

    if (diverged) {
      logger.warn({ surface, deltaPiastres, dateBucket }, 'networth_shadow_divergence');
    }

    const update = {
      $inc: {
        comparisonCount: 1,
        divergenceCount: diverged ? 1 : 0,
      },
      $max: {
        maxDeltaPiastres: deltaPiastres,
      },
    };
    if (diverged) {
      update.$set = { lastDivergedAt: new Date() };
    }

    await NetWorthShadowMetric.findOneAndUpdate(
      { surface, dateBucket },
      update,
      { upsert: true }
    );
  } catch (_err) {
    // Non-fatal: shadow-read telemetry must never fail user requests
  }
}

module.exports = {
  isCanonicalNetWorthEnabled,
  computeCanonicalNetWorth,
  recordShadowComparison,
};
