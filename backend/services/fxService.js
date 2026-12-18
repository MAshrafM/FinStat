// backend/services/fxService.js
const portfolioService = require('../utils/portfolioService');
const marketPriceService = require('../utils/marketPriceService');
const forexRevaluation = require('../utils/forexRevaluation');
const netWorthService = require('./netWorthService');
const Currency = require('../models/Currency');
const ForexRateHistory = require('../models/ForexRateHistory');
const { getGold24kBenchmarkBarsSafe } = require('./benchmarkService');

/**
 * Calculates current purchasing power in 24K gold grams and USD,
 * compiles a historical timeline of purchasing power,
 * and provides mark-to-market valuations for foreign currency positions.
 *
 * @param {string|ObjectId} userId - User or managed tenant ID
 * @param {Object} options - { forceRefresh, limit }
 * @returns {Promise<Object>} { current, timeline, currencyHoldings }
 */
async function calculatePurchasingPower(userId, options = {}) {
  // 1. Canonical Net Worth (AUD2-FUNC-002: eliminates liquid-cash double-counting & missing netBrokerCash)
  let canonical = {
    totalLiquidAssets: 0,
    investedMarketValue: 0,
    brokerCash: 0,
    netWorth: 0,
  };
  try {
    canonical = await netWorthService.computeCanonicalNetWorth(userId, {
      forceRefresh: Boolean(options.forceRefresh),
    });
  } catch (_err) {
    // Default to zero if holdings/DB unavailable
  }

  let legacyNetWorth = Number((canonical.investedMarketValue + canonical.totalLiquidAssets).toFixed(2));
  try {
    const portfolioSummary = await portfolioService.getPortfolioSummary(userId, {
      forceRefresh: Boolean(options.forceRefresh),
    });
    // Legacy formula without double-counting Cash holdings already inside totalCurrentValue
    legacyNetWorth = Number(
      (Number(portfolioSummary?.totalCurrentValue || 0) + Number(portfolioSummary?.netBrokerCash || 0)).toFixed(2)
    );
  } catch (_err) {
    // fallback to canonical assets sum
  }

  const useCanonical = netWorthService.isCanonicalNetWorthEnabled();
  if (!useCanonical) {
    await netWorthService.recordShadowComparison({
      surface: 'purchasing_power',
      legacyNetWorth,
      canonicalNetWorth: canonical.netWorth,
    });
  }

  const netWorthEgp = useCanonical ? canonical.netWorth : legacyNetWorth;

  // 3. Current 24K Gold Price per gram
  let price24k = 0;
  let goldPriceStatus = 'live';
  let goldPriceSource = 'unknown';
  try {
    const goldRes = await marketPriceService.getGoldPrices({
      forceRefresh: Boolean(options.forceRefresh),
    });
    price24k = Number(goldRes?.data?.['24'] || 0);
    goldPriceStatus = goldRes?.isStale ? 'stale' : 'live';
    goldPriceSource = goldRes?.source || 'market-price-service';
  } catch (_err) {
    goldPriceStatus = 'stale';
  }

  // 4. Current Exchange Rates (USD & other currencies)
  let usdRate = 0;
  let usdRateStatus = 'live';
  let forexSource = 'CIB';
  let ratesMap = {};
  try {
    const ratesRes = await forexRevaluation.fetchLatestRates();
    ratesMap = ratesRes?.rates || {};
    usdRate = Number(ratesMap['USD'] || 0);
    usdRateStatus = ratesRes?.isStale ? 'stale' : 'live';
    forexSource = ratesRes?.rateSource || 'CIB';
  } catch (_err) {
    usdRateStatus = 'stale';
  }

  // 5. Purchasing Power calculations (zero-safe, non-NaN)
  const purchasingPowerGoldGrams = price24k > 0 ? Number((netWorthEgp / price24k).toFixed(2)) : 0;
  const purchasingPowerUsd = usdRate > 0 ? Number((netWorthEgp / usdRate).toFixed(2)) : 0;

  // 6. Historical timeline (latest 90 snapshots, reversed for chronological order)
  const limit = Math.min(365, Math.max(1, parseInt(options.limit, 10) || 90));
  const rawSnapshots = await ForexRateHistory.find({ baseCurrency: 'EGP' })
    .sort({ date: -1 })
    .limit(limit)
    .lean();

  const goldBenchmarkBars = await getGold24kBenchmarkBarsSafe();
  const goldBenchmarkMap = new Map(goldBenchmarkBars.map((b) => [b.date, b.close]));
  const goldBenchmarkDates = goldBenchmarkBars.map((b) => b.date);

  const resolveHistoricalGold24k = (dateInput) => {
    if (goldBenchmarkDates.length === 0 || !dateInput) return null;
    const d = new Date(dateInput);
    if (Number.isNaN(d.getTime())) return null;
    const dateKey = d.toISOString().slice(0, 10);
    if (goldBenchmarkMap.has(dateKey)) return goldBenchmarkMap.get(dateKey);
    const targetMs = Date.parse(`${dateKey}T00:00:00Z`);
    for (let i = goldBenchmarkDates.length - 1; i >= 0; i -= 1) {
      const candidate = goldBenchmarkDates[i];
      if (candidate <= dateKey) {
        const diffDays = (targetMs - Date.parse(`${candidate}T00:00:00Z`)) / (24 * 60 * 60 * 1000);
        if (diffDays <= 7) return goldBenchmarkMap.get(candidate);
        break;
      }
    }
    return null;
  };

  const chronologicalSnapshots = rawSnapshots.reverse();
  const timeline = chronologicalSnapshots.map((s) => {
    const snapRates = s.rates instanceof Map ? Object.fromEntries(s.rates) : (s.rates || {});
    const rateUsd = Number(snapRates['USD'] || 0);

    // Phase 4 (R8-1): Prefer COMEX-derived BenchmarkHistory GOLD_24K_EGP over legacy synthetic USD ratio
    const benchmarkGold24k = resolveHistoricalGold24k(s.date);
    const histGold24k =
      Number.isFinite(benchmarkGold24k) && benchmarkGold24k > 0
        ? Number(benchmarkGold24k.toFixed(2))
        : usdRate > 0 && rateUsd > 0 && price24k > 0
        ? Number((price24k * (rateUsd / usdRate)).toFixed(2))
        : price24k;

    const pGold = histGold24k > 0 ? Number((netWorthEgp / histGold24k).toFixed(2)) : 0;
    const pUsd = rateUsd > 0 ? Number((netWorthEgp / rateUsd).toFixed(2)) : 0;

    return {
      date: s.date,
      usdRate: rateUsd,
      goldPrice24k: histGold24k,
      purchasingPowerGoldGrams: pGold,
      purchasingPowerUsd: pUsd,
      netWorthEgp,
    };
  });

  // 7. Mark-to-Market Foreign Currency Holdings (GAP-014)
  const activeCurrencies = await Currency.find({ user: userId, deletedAt: null })
    .sort({ date: -1 })
    .lean();

  const currencyHoldings = activeCurrencies.map((c) => {
    const code = forexRevaluation.normalizeCurrencyCode(c.currencyCode || c.name || '');
    const currentRate = Number(ratesMap[code] || c.currentRate || c.purchaseRate || 0);
    const amount = Number(c.amount || 0);
    const purchaseRate = Number(c.purchaseRate || (amount > 0 && c.price ? c.price / amount : 0));
    const costBasisEgp = Number(
      (c.priceInPiastres ? c.priceInPiastres / 100 : c.price || amount * purchaseRate).toFixed(2)
    );
    const currentValueEgp = Number((amount * currentRate).toFixed(2));
    const currentValueUsd = usdRate > 0 ? Number((currentValueEgp / usdRate).toFixed(2)) : (code === 'USD' ? amount : 0);
    const unrealizedGainLossEgp = Number((currentValueEgp - costBasisEgp).toFixed(2));
    const unrealizedGainLossPercentage =
      costBasisEgp > 0 ? Number(((unrealizedGainLossEgp / costBasisEgp) * 100).toFixed(2)) : 0;

    return {
      _id: c._id,
      name: c.name,
      currencyCode: code,
      amount,
      purchaseRate,
      currentRate,
      costBasisEgp,
      currentValueEgp,
      currentValueUsd,
      unrealizedGainLossEgp,
      unrealizedGainLossPercentage,
      date: c.date,
    };
  });

  return {
    current: {
      netWorthEgp,
      goldPrice24k: price24k,
      usdRate,
      purchasingPowerGoldGrams,
      purchasingPowerUsd,
      goldPriceStatus,
      goldPriceSource,
      usdRateStatus,
      forexSource,
    },
    timeline,
    currencyHoldings,
  };
}

module.exports = {
  calculatePurchasingPower,
};

