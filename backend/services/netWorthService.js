// backend/services/netWorthService.js
const mongoose = require('mongoose');
const Expenditure = require('../models/Expenditure');
const CardTransaction = require('../models/CardTransaction');
const NetWorthShadowMetric = require('../models/NetWorthShadowMetric');
const lendingService = require('./lendingService');
const { toPiastres, fromPiastres } = require('../utils/currencyUtils');
const { resolveLiquidBalanceInPiastres } = require('../utils/ledgerHelpers');
const { getTenantLiquidBalancesInPiastres } = require('./bankAccountService');
const { logger } = require('../utils/logger');

/**
 * Evaluates the USE_CANONICAL_NET_WORTH feature flag dynamically per call (AUD2-FUNC-002).
 * Enabled by default so Dashboard, Comprehensive Report, and FX Purchasing Power share one
 * canonical Net Worth calculation; set USE_CANONICAL_NET_WORTH=false to run shadow-read mode.
 */
function isCanonicalNetWorthEnabled() {
  return process.env.USE_CANONICAL_NET_WORTH !== 'false';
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

  const [
    latestExpenditure,
    multiBankLiquid,
    resolvedHoldings,
    resolvedBrokerCash,
    loansSummary,
    cardAgg,
  ] = await Promise.all([
    expPromise.catch(() => null),
    getTenantLiquidBalancesInPiastres(userObjectId).catch(() => null),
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

  // 1. Liquid cash balances (flag-gated BankAccount aggregation or legacy 3-bucket fallback)
  const useMultiBank = Boolean(multiBankLiquid);
  const liquidBankInPiastres = useMultiBank
    ? multiBankLiquid.bank
    : resolveLiquidBalanceInPiastres(latestExpenditure, 'bank');
  const liquidCashInPiastres = useMultiBank
    ? multiBankLiquid.cash
    : resolveLiquidBalanceInPiastres(latestExpenditure, 'cash');
  const liquidPrepaidInPiastres = useMultiBank
    ? multiBankLiquid.prepaid
    : resolveLiquidBalanceInPiastres(latestExpenditure, 'prepaid');

  const brokerCashInPiastres = toPiastres(resolvedBrokerCash);
  const totalLiquidAssetsInPiastres =
    liquidBankInPiastres + liquidCashInPiastres + liquidPrepaidInPiastres + brokerCashInPiastres;

  // 2. Invested market values (strictly excluding assetType === 'Cash' to prevent double-counting)
  const safeHoldings = Array.isArray(resolvedHoldings) ? resolvedHoldings : [];
  const allocationPiastres = {
    equities: 0,
    mutualFunds: 0,
    certificates: 0,
    gold: 0,
    realEstate: 0,
    forex: 0,
  };
  let investedMarketValueInPiastres = 0;
  for (const h of safeHoldings) {
    if (!h || h.assetType === 'Cash') continue;
    const val = toPiastres(h.currentValue || 0);
    investedMarketValueInPiastres += val;
    if (h.assetType === 'Stock') allocationPiastres.equities += val;
    else if (h.assetType === 'Mutual Fund') allocationPiastres.mutualFunds += val;
    else if (h.assetType === 'Certificate') allocationPiastres.certificates += val;
    else if (h.assetType === 'Gold') allocationPiastres.gold += val;
    else if (h.assetType === 'Real Estate') allocationPiastres.realEstate += val;
    else if (h.assetType === 'Currency') allocationPiastres.forex += val;
  }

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
    liquidAccountsSource: useMultiBank ? 'bank_accounts' : 'legacy_expenditure',
    liquidAccountsBreakdown: useMultiBank ? multiBankLiquid.accounts : null,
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
    assetAllocation: {
      equities: fromPiastres(allocationPiastres.equities),
      mutualFunds: fromPiastres(allocationPiastres.mutualFunds),
      certificates: fromPiastres(allocationPiastres.certificates),
      gold: fromPiastres(allocationPiastres.gold),
      realEstate: fromPiastres(allocationPiastres.realEstate),
      forex: fromPiastres(allocationPiastres.forex),
      liquidCash: fromPiastres(Math.max(0, totalLiquidAssetsInPiastres)),
      receivables: fromPiastres(lendingReceivablesInPiastres),
    },
    allocationInPiastres: {
      equities: allocationPiastres.equities,
      mutualFunds: allocationPiastres.mutualFunds,
      certificates: allocationPiastres.certificates,
      gold: allocationPiastres.gold,
      realEstate: allocationPiastres.realEstate,
      forex: allocationPiastres.forex,
      liquidCash: totalLiquidAssetsInPiastres,
      receivables: lendingReceivablesInPiastres,
    },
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
