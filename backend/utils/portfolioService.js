// backend/utils/portfolioService.js
const mongoose = require('mongoose');
const Trade = require('../models/Trade');
const MutualFundTrade = require('../models/MutualFundTrade');
const Gold = require('../models/Gold');
const Certificate = require('../models/Certificate');
const Currency = require('../models/Currency');
const RealEstate = require('../models/RealEstate');
const FractionalProperty = require('../models/FractionalProperty');
const { computeFractionalMetrics } = require('../services/fractionalRealEstateService');
const Expenditure = require('../models/Expenditure');

const User = require('../models/User');
const CorporateAction = require('../models/CorporateAction');
const { calculateCostBasis } = require('./costBasisEngine');
const { applyCorporateActions } = require('./corporateActionEngine');
const { to24kEquivalentGrams } = require('./goldStandardizer');
const { fromPiastres } = require('./currencyUtils');
const { resolveLiquidBalanceInPiastres } = require('./ledgerHelpers');
const marketPriceService = require('./marketPriceService');
const { calculateXIRR, calculateROI } = require('./performanceCalculator');
const { currencyMap } = require('./currencyMapHelper');

// In-memory user portfolio & holdings cache (5-minute TTL per user) + in-flight coalescer (AUDIT-V3 W1a U3)
const userPortfolioCache = new Map();
const userHoldingsCache = new Map();
const inFlightHoldings = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;

// Phase A2-4b (AUD2-DB-019): Safely execute Mongoose queries with .lean() while remaining compatible with unit test mocks
const runLean = (query) => (query && typeof query.lean === 'function' ? query.lean() : query);

/**
 * Invalidate portfolio & holdings cache for a specific user or all users
 */
function invalidatePortfolioCache(userId = null) {
  if (userId) {
    const prefix = userId.toString();
    for (const map of [userPortfolioCache, userHoldingsCache, inFlightHoldings]) {
      for (const key of map.keys()) {
        if (key === prefix || key.startsWith(`${prefix}_`)) {
          map.delete(key);
        }
      }
    }
  } else {
    userPortfolioCache.clear();
    userHoldingsCache.clear();
    inFlightHoldings.clear();
  }
}

/**
 * Normalizes Currency Names to standard codes (e.g. Dollar -> USD)
 */
function getNormalizedCurrencyCode(name) {
  if (!name) return 'EGP';
  const trimmed = name.trim();
  return currencyMap[trimmed] || trimmed.toUpperCase();
}

/**
 * Gathers and normalizes all open holdings across all asset classes for a user.
 * Uses bounded parallel DB batches, parallel fund price fetches, and in-flight coalescing (AUDIT-V3 W1a U3).
 */
async function getAllHoldings(effectiveUserId, { forceRefresh = false, costBasisMethod: methodOverride = null } = {}) {
  const cacheKey = `${effectiveUserId.toString()}_${methodOverride || 'default'}`;
  const isTestEnv = process.env.NODE_ENV === 'test';

  if (!forceRefresh && !isTestEnv) {
    const cached = userHoldingsCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return cached.data;
    }
    if (inFlightHoldings.has(cacheKey)) {
      return inFlightHoldings.get(cacheKey);
    }
  }

  const workPromise = computeAllHoldings(effectiveUserId, { forceRefresh, costBasisMethod: methodOverride });
  if (!forceRefresh && !isTestEnv) {
    inFlightHoldings.set(cacheKey, workPromise);
  }

  try {
    const result = await workPromise;
    if (!isTestEnv) {
      userHoldingsCache.set(cacheKey, { data: result, timestamp: Date.now() });
    }
    return result;
  } finally {
    inFlightHoldings.delete(cacheKey);
  }
}

async function computeAllHoldings(effectiveUserId, { forceRefresh = false, costBasisMethod: methodOverride = null } = {}) {
  const userObjectId = new mongoose.Types.ObjectId(effectiveUserId);
  const holdings = [];

  // Bounded Batch 1: Market prices + Stock/MF/User DB reads in parallel (respects Vercel maxPoolSize: 5)
  const [
    stockPricesRes,
    goldPricesRes,
    currencyRatesRes,
    userDoc,
    corporateActions,
    rawTrades,
    rawMfTrades,
  ] = await Promise.all([
    marketPriceService.getStockPrices({ forceRefresh }),
    marketPriceService.getGoldPrices({ forceRefresh }),
    marketPriceService.getCurrencyRates({ forceRefresh }),
    runLean(User.findById(userObjectId).select('costBasisMethod')),
    runLean(CorporateAction.find({ user: userObjectId, deletedAt: null })),
    runLean(Trade.find({ user: userObjectId, deletedAt: null }).sort({ date: 1, createdAt: 1 })),
    runLean(MutualFundTrade.find({ user: userObjectId, deletedAt: null }).sort({ date: 1, createdAt: 1 })),
  ]);

  const rawStockList = Array.isArray(stockPricesRes.data)
    ? stockPricesRes.data
    : (stockPricesRes.data?.prices || stockPricesRes.data?.data || []);

  const stockPrices = Array.isArray(rawStockList)
    ? rawStockList.reduce((acc, item) => {
        if (!item) return acc;
        const symbol = item.code || item.symbol || item.stockCode || item.ticker;
        const price = Number(item.value ?? item.price ?? item.lastPrice ?? item.close) || 0;
        if (symbol) {
          acc[symbol] = price;
        }
        return acc;
      }, {})
    : {};

  const goldPrices = goldPricesRes.data || { '24': 0, '21': 0, '18': 0 };
  const currencyRates = Array.isArray(currencyRatesRes.data) ? currencyRatesRes.data : [];

  // ----------------------------------------------------
  // 1. STOCKS (Equities) - with Cost-Basis & Corporate Actions Engine
  // ----------------------------------------------------
  const costBasisMethod = methodOverride || userDoc?.costBasisMethod || 'average';
  const adjustedTrades = typeof applyCorporateActions === 'function'
    ? applyCorporateActions(rawTrades, corporateActions)
    : rawTrades;

  const stockGroupMap = new Map();
  for (const t of adjustedTrades) {
    const groupSymbol = t.underlyingStockCode || t.stockCode;
    if (!groupSymbol) continue;
    const iter = t.iteration !== undefined && t.iteration !== null ? t.iteration : 0;
    const key = `${t.broker}_${groupSymbol}_${iter}`;
    if (!stockGroupMap.has(key)) {
      stockGroupMap.set(key, { broker: t.broker, stockCode: groupSymbol, iteration: iter, trades: [] });
    }
    stockGroupMap.get(key).trades.push(t);
  }

  for (const group of stockGroupMap.values()) {
    const costResult = calculateCostBasis(group.trades, costBasisMethod);
    if (costResult.currentShares <= 0) continue;

    const symbol = group.stockCode;
    const shares = costResult.currentShares;
    const avgBuyPrice = costResult.averageBuyPrice;
    const totalCost = costResult.remainingCostBasis;

    let currentPrice = stockPrices[symbol];
    let priceStatus = 'live';

    if (currentPrice && currentPrice > 0) {
      priceStatus = stockPricesRes.isStale ? 'stale' : 'live';
    } else {
      currentPrice = avgBuyPrice;
      priceStatus = 'stale';
    }

    const currentValue = shares * currentPrice;
    const unrealizedPnL = currentValue - totalCost;
    const unrealizedPnLPercentage = totalCost > 0 ? (unrealizedPnL / totalCost) * 100 : 0;

    holdings.push({
      id: `stock_${symbol}_${group.broker}_${group.iteration || 0}`,
      name: `${symbol} (${group.broker})`,
      symbol,
      broker: group.broker,
      assetType: 'Stock',
      category: 'Equities',
      quantity: shares,
      unitLabel: 'Shares',
      avgBuyPrice: Number(avgBuyPrice.toFixed(2)),
      currentPrice: Number(currentPrice.toFixed(2)),
      totalCost: Number(totalCost.toFixed(2)),
      currentValue: Number(currentValue.toFixed(2)),
      unrealizedPnL: Number(unrealizedPnL.toFixed(2)),
      unrealizedPnLPercentage: Number(unrealizedPnLPercentage.toFixed(2)),
      priceStatus,
      costBasisMethod,
      sourceUrl: '/trade-summary',
      updatedAt: new Date(stockPricesRes.timestamp),
    });
  }

  // ----------------------------------------------------
  // 2. MUTUAL FUNDS (AUD2-FUNC-006: Cost-Basis Engine Parity + Parallel Fund Prices)
  // ----------------------------------------------------
  const mfGroupMap = new Map();
  for (const t of rawMfTrades || []) {
    if (!t.code) continue;
    if (!mfGroupMap.has(t.code)) {
      mfGroupMap.set(t.code, { code: t.code, name: t.name, trades: [] });
    }
    mfGroupMap.get(t.code).trades.push({
      _id: t._id,
      date: t.date,
      type: t.type === 'Coupon' ? 'Dividend' : t.type,
      shares: t.type === 'Coupon' ? 0 : Number(t.units || 0),
      price: Number(t.price || 0),
      totalValue: Number(t.totalValue || 0),
      fees: Number(t.fees || 0),
    });
  }

  const activeMfEntries = [];
  for (const group of mfGroupMap.values()) {
    const costResult = calculateCostBasis(group.trades, costBasisMethod);
    if (costResult.currentShares > 0) {
      activeMfEntries.push({ group, costResult });
    }
  }

  const mfPriceResults = await Promise.all(
    activeMfEntries.map(({ group }) =>
      marketPriceService.getFundPrice(group.name, { forceRefresh })
    )
  );

  for (let i = 0; i < activeMfEntries.length; i++) {
    const { group, costResult } = activeMfEntries[i];
    const fundPriceRes = mfPriceResults[i];
    const fundName = group.name;
    const code = group.code;
    const units = costResult.currentShares;
    const totalCost = costResult.remainingCostBasis;
    const avgBuyPrice = units > 0 ? totalCost / units : 0;

    let currentPrice = 0;
    let priceStatus = 'stale';

    if (fundPriceRes?.data && Array.isArray(fundPriceRes.data.rows)) {
      const fundRow = fundPriceRes.data.rows.find((f) => f.name === fundName);
      if (fundRow && fundRow.price > 0) {
        currentPrice = fundRow.price;
        priceStatus = fundPriceRes.isStale ? 'stale' : 'live';
      }
    }

    if (currentPrice <= 0) {
      currentPrice = avgBuyPrice;
      priceStatus = 'stale';
    }

    const currentValue = units * currentPrice;
    const unrealizedPnL = currentValue - totalCost;
    const unrealizedPnLPercentage = totalCost > 0 ? (unrealizedPnL / totalCost) * 100 : 0;

    holdings.push({
      id: `mf_${code}`,
      name: fundName,
      symbol: code,
      assetType: 'Mutual Fund',
      category: 'Mutual Funds',
      quantity: units,
      unitLabel: 'Units',
      avgBuyPrice: Number(avgBuyPrice.toFixed(2)),
      currentPrice: Number(currentPrice.toFixed(2)),
      totalCost: Number(totalCost.toFixed(2)),
      currentValue: Number(currentValue.toFixed(2)),
      unrealizedPnL: Number(unrealizedPnL.toFixed(2)),
      unrealizedPnLPercentage: Number(unrealizedPnLPercentage.toFixed(2)),
      priceStatus,
      costBasisMethod,
      sourceUrl: '/mutual-funds/summary',
      updatedAt: new Date(fundPriceRes.timestamp),
    });
  }

  // ----------------------------------------------------
  // 3. GOLD (Precious Metals)
  // ----------------------------------------------------
  const goldHoldings = await Gold.aggregate([
    { $match: { user: userObjectId, deletedAt: null, status: 'hold' } },
    {
      $group: {
        _id: '$karat',
        totalWeight: { $sum: '$weight' },
        totalPaid: { $sum: '$paid' },
      },
    },
  ]);

  for (const item of goldHoldings) {
    const karat = item._id;
    const weight = item.totalWeight;
    const totalCost = item.totalPaid;
    const avgBuyPrice = weight > 0 ? totalCost / weight : 0;

    let currentPricePerGram = goldPrices[karat] || 0;
    let priceStatus = 'live';

    if (currentPricePerGram > 0) {
      priceStatus = goldPricesRes.isStale ? 'stale' : 'live';
    } else {
      currentPricePerGram = avgBuyPrice;
      priceStatus = 'stale';
    }

    const currentValue = weight * currentPricePerGram;
    const unrealizedPnL = currentValue - totalCost;
    const unrealizedPnLPercentage = totalCost > 0 ? (unrealizedPnL / totalCost) * 100 : 0;

    const spotPrice24k = Number(goldPrices['24'] || goldPrices['24K'] || 0);
    const equivalentGrams24k = to24kEquivalentGrams(weight, karat);
    const standardizedValue = Number((equivalentGrams24k * spotPrice24k).toFixed(2));

    holdings.push({
      id: `gold_${karat}k`,
      name: `Gold ${karat}K`,
      symbol: `${karat}K Gold`,
      assetType: 'Gold',
      category: 'Precious Metals',
      karat,
      quantity: weight,
      unitLabel: 'Grams',
      avgBuyPrice: Number(avgBuyPrice.toFixed(2)),
      currentPrice: Number(currentPricePerGram.toFixed(2)),
      totalCost: Number(totalCost.toFixed(2)),
      currentValue: Number(currentValue.toFixed(2)),
      equivalentGrams24k,
      spotPrice24k,
      standardizedValue,
      unrealizedPnL: Number(unrealizedPnL.toFixed(2)),
      unrealizedPnLPercentage: Number(unrealizedPnLPercentage.toFixed(2)),
      priceStatus,
      sourceUrl: '/gold-wallet/summary',
      updatedAt: new Date(goldPricesRes.timestamp),
    });
  }

  // ----------------------------------------------------
  // 4. BANK CERTIFICATES
  // ----------------------------------------------------
  const certificates = await runLean(Certificate.find({ user: userObjectId, deletedAt: null }));
  const safeCertificates = Array.isArray(certificates) ? certificates : [];
  const now = new Date();

  for (const cert of safeCertificates) {
    if (!cert || !cert.amount) continue;

    const startDate = cert.startDate ? new Date(cert.startDate) : new Date();
    const periodMonths = Number(cert.period) || 12;
    const maturityDate = new Date(startDate);
    maturityDate.setMonth(maturityDate.getMonth() + periodMonths);

    // If explicitly marked as redeemed, matured, or withdrawn
    if (['redeemed', 'matured', 'withdrawn'].includes(String(cert.status || '').toLowerCase())) {
      continue;
    }

    // Only consider active certificates (started and not yet matured/expired)
    const isExpired = now > maturityDate;
    const isActive = now >= startDate && !isExpired;
    if (!isActive) {
      continue;
    }

    const totalCost = Number(cert.amount) || 0;
    const currentValue = totalCost; // Active principal
    const annualInterest = Number(cert.interest) || 0;
    const expectedReturn = totalCost * (1 + (annualInterest / 100) * (periodMonths / 12));
    const totalExpectedYield = expectedReturn - totalCost;

    holdings.push({
      id: `cert_${cert._id}`,
      name: `${cert.name} (${annualInterest}% - ${periodMonths}m)`,
      symbol: cert.name,
      assetType: 'Certificate',
      category: 'Fixed Income',
      quantity: 1,
      unitLabel: 'Certificate',
      avgBuyPrice: Number(totalCost.toFixed(2)),
      currentPrice: Number(totalCost.toFixed(2)),
      totalCost: Number(totalCost.toFixed(2)),
      currentValue: Number(currentValue.toFixed(2)),
      unrealizedPnL: Number(totalExpectedYield.toFixed(2)), // Expected maturity yield
      unrealizedPnLPercentage: Number(annualInterest.toFixed(2)),
      priceStatus: 'fixed',
      sourceUrl: '/certificates',
      updatedAt: cert.updatedAt || new Date(),
    });
  }

  // ----------------------------------------------------
  // 5. FOREIGN CURRENCY WALLET
  // ----------------------------------------------------
  const currencyHoldings = await Currency.aggregate([
    { $match: { user: userObjectId, deletedAt: null } },
    {
      $group: {
        _id: '$name',
        totalAmount: { $sum: '$amount' },
        totalPrice: { $sum: '$price' },
      },
    },
    { $match: { totalAmount: { $gt: 0 } } },
  ]);

  for (const curr of currencyHoldings) {
    const currencyName = curr._id;
    const currencyCode = getNormalizedCurrencyCode(currencyName);
    const amount = curr.totalAmount;
    const totalCost = curr.totalPrice;
    const avgBuyPrice = amount > 0 ? totalCost / amount : 0;

    let currentRate = 0;
    let priceStatus = 'live';

    const rateObj = currencyRates.find((r) => r.currencyID === currencyCode);
    if (rateObj && rateObj.sellRate > 0) {
      currentRate = rateObj.sellRate;
      priceStatus = currencyRatesRes.isStale ? 'stale' : 'live';
    } else {
      currentRate = avgBuyPrice;
      priceStatus = 'stale';
    }

    const currentValue = amount * currentRate;
    const unrealizedPnL = currentValue - totalCost;
    const unrealizedPnLPercentage = totalCost > 0 ? (unrealizedPnL / totalCost) * 100 : 0;

    holdings.push({
      id: `currency_${currencyCode}`,
      name: `${currencyName} (${currencyCode})`,
      symbol: currencyCode,
      assetType: 'Currency',
      category: 'Foreign Exchange',
      quantity: amount,
      unitLabel: currencyCode,
      avgBuyPrice: Number(avgBuyPrice.toFixed(2)),
      currentPrice: Number(currentRate.toFixed(2)),
      totalCost: Number(totalCost.toFixed(2)),
      currentValue: Number(currentValue.toFixed(2)),
      unrealizedPnL: Number(unrealizedPnL.toFixed(2)),
      unrealizedPnLPercentage: Number(unrealizedPnLPercentage.toFixed(2)),
      priceStatus,
      sourceUrl: '/currency',
      updatedAt: new Date(currencyRatesRes.timestamp),
    });
  }

  // ----------------------------------------------------
  // 6. REAL ESTATE (Manual Valuation Model)
  // ----------------------------------------------------
  const properties = await runLean(RealEstate.find({ user: userObjectId, deletedAt: null, status: 'Owned' }));
  const safeProperties = Array.isArray(properties) ? properties : [];

  for (const prop of safeProperties) {
    const totalCost = prop.purchasePrice || 0;
    const currentValue = prop.currentValuation || 0;
    const unrealizedPnL = currentValue - totalCost;
    const unrealizedPnLPercentage = totalCost > 0 ? (unrealizedPnL / totalCost) * 100 : 0;
    const quantity = prop.area > 0 ? prop.area : 1;
    const unitLabel = prop.area > 0 ? 'm²' : 'Property';
    const avgBuyPrice = quantity > 0 ? totalCost / quantity : totalCost;
    const currentPrice = quantity > 0 ? currentValue / quantity : currentValue;

    holdings.push({
      id: `re_${prop._id}`,
      name: `${prop.name}${prop.location ? ` (${prop.location})` : ''}`,
      symbol: prop.type || 'Real Estate',
      assetType: 'Real Estate',
      category: 'Real Estate',
      quantity,
      unitLabel,
      avgBuyPrice: Number(avgBuyPrice.toFixed(2)),
      currentPrice: Number(currentPrice.toFixed(2)),
      totalCost: Number(totalCost.toFixed(2)),
      currentValue: Number(currentValue.toFixed(2)),
      unrealizedPnL: Number(unrealizedPnL.toFixed(2)),
      unrealizedPnLPercentage: Number(unrealizedPnLPercentage.toFixed(2)),
      priceStatus: 'manual',
      sourceUrl: '/real-estate',
      updatedAt: prop.updatedAt || new Date(),
    });
  }

  // 6b. FRACTIONAL REAL ESTATE (SAFE by Madinet Masr & Nawy Shares — rolled into 'Real Estate')
  let fractionalProps = [];
  if (typeof FractionalProperty?.find === 'function') {
    const rawFrac = await runLean(
      FractionalProperty.find({ user: userObjectId, deletedAt: null, status: { $ne: 'exited' } })
    );
    fractionalProps = Array.isArray(rawFrac) ? rawFrac : [];
  }

  for (const frac of fractionalProps) {
    const m = computeFractionalMetrics(frac).metrics;
    const totalCost = m.activeCostBasis;
    const currentValue = m.netWorthEquity;
    const unrealizedPnL = m.unrealizedGain;
    const unrealizedPnLPercentage = totalCost > 0 ? (unrealizedPnL / totalCost) * 100 : 0;
    const quantity = m.remainingShares > 0 ? m.remainingShares : 1;
    const avgBuyPrice = quantity > 0 ? totalCost / quantity : totalCost;
    const currentPrice = quantity > 0 ? currentValue / quantity : currentValue;

    holdings.push({
      id: `frac_${frac._id}`,
      name: `${frac.propertyName}${frac.location ? ` (${frac.location})` : ''}`,
      symbol: frac.provider === 'SAFE_Madinet_Masr' ? 'SAFE' : 'Nawy Shares',
      assetType: 'Real Estate',
      category: 'Real Estate',
      quantity,
      unitLabel: 'Shares',
      avgBuyPrice: Number(avgBuyPrice.toFixed(2)),
      currentPrice: Number(currentPrice.toFixed(2)),
      totalCost: Number(totalCost.toFixed(2)),
      currentValue: Number(currentValue.toFixed(2)),
      unrealizedPnL: Number(unrealizedPnL.toFixed(2)),
      unrealizedPnLPercentage: Number(unrealizedPnLPercentage.toFixed(2)),
      priceStatus: 'manual',
      purchaseDate: frac.purchaseDate || frac.createdAt || null,
      sourceUrl: `/real-estate/fractional/${frac._id}`,
      updatedAt: frac.updatedAt || new Date(),
    });
  }

  // ----------------------------------------------------
  // 7. LIQUID CASH & BANK BALANCES (Expenditure Ledger)
  // ----------------------------------------------------
  const latestExpenditure = await runLean(Expenditure.findOne({ user: userObjectId, deletedAt: null }).sort({ date: -1, _id: -1 }));
  if (latestExpenditure) {
    const readLiquidEgp = (key) => fromPiastres(resolveLiquidBalanceInPiastres(latestExpenditure, key));
    const liquidBank = readLiquidEgp('bank');
    const liquidCash = readLiquidEgp('cash');
    const liquidPrepaid = readLiquidEgp('prepaid');
    const expDate = latestExpenditure.updatedAt || latestExpenditure.date || new Date();

    if (liquidBank > 0) {
      holdings.push({
        id: 'cash_bank',
        name: 'Bank Account Balance',
        symbol: 'EGP (Bank)',
        assetType: 'Cash',
        category: 'Cash & Equivalents',
        quantity: liquidBank,
        unitLabel: 'EGP',
        avgBuyPrice: 1,
        currentPrice: 1,
        totalCost: Number(liquidBank.toFixed(2)),
        currentValue: Number(liquidBank.toFixed(2)),
        unrealizedPnL: 0,
        unrealizedPnLPercentage: 0,
        priceStatus: 'fixed',
        sourceUrl: '/expenditures',
        updatedAt: expDate,
      });
    }

    if (liquidCash > 0) {
      holdings.push({
        id: 'cash_physical',
        name: 'Cash in Hand',
        symbol: 'EGP (Cash)',
        assetType: 'Cash',
        category: 'Cash & Equivalents',
        quantity: liquidCash,
        unitLabel: 'EGP',
        avgBuyPrice: 1,
        currentPrice: 1,
        totalCost: Number(liquidCash.toFixed(2)),
        currentValue: Number(liquidCash.toFixed(2)),
        unrealizedPnL: 0,
        unrealizedPnLPercentage: 0,
        priceStatus: 'fixed',
        sourceUrl: '/expenditures',
        updatedAt: expDate,
      });
    }

    if (liquidPrepaid > 0) {
      holdings.push({
        id: 'cash_prepaid',
        name: 'Prepaid Wallet / Card',
        symbol: 'EGP (Prepaid)',
        assetType: 'Cash',
        category: 'Cash & Equivalents',
        quantity: liquidPrepaid,
        unitLabel: 'EGP',
        avgBuyPrice: 1,
        currentPrice: 1,
        totalCost: Number(liquidPrepaid.toFixed(2)),
        currentValue: Number(liquidPrepaid.toFixed(2)),
        unrealizedPnL: 0,
        unrealizedPnLPercentage: 0,
        priceStatus: 'fixed',
        sourceUrl: '/expenditures',
        updatedAt: expDate,
      });
    }
  }

  return holdings;
}

/**
 * Extracts dated cash flows from historical transactions across all assets
 * to feed into the XIRR engine.
 */
async function getPortfolioCashFlows(effectiveUserId, totalTerminalValue = 0) {
  const userObjectId = new mongoose.Types.ObjectId(effectiveUserId);
  const cashFlows = [];

  // 1. Trades - Option C: External vs Internal Broker Boundary
  const trades = await runLean(Trade.find({ user: userObjectId, deletedAt: null }).select('broker date type totalValue totalValueInPiastres'));

  // Identify brokers with TopUp or Withdraw records
  const brokersWithTopUp = new Set();
  for (const t of trades) {
    if (t.type === 'TopUp' || t.type === 'Withdraw') {
      if (t.broker) brokersWithTopUp.add(t.broker);
    }
  }

  for (const t of trades) {
    const isTopUpBroker = t.broker && brokersWithTopUp.has(t.broker);

    if (isTopUpBroker) {
      // For brokers with TopUp/Withdraw, only TopUp (inflow) and Withdraw (outflow) cross the external boundary
      if (t.type === 'TopUp') {
        cashFlows.push({ amount: -Math.abs(t.totalValue), date: new Date(t.date) });
      } else if (t.type === 'Withdraw') {
        cashFlows.push({ amount: Math.abs(t.totalValue), date: new Date(t.date) });
      }
      // Internal transactions (Buy, Sell, Dividend) are internal cash transfers within the broker wallet
    } else {
      // For legacy brokers without TopUp records, fallback to direct trade cash flows
      if (t.type === 'Buy') {
        cashFlows.push({ amount: -Math.abs(t.totalValue), date: new Date(t.date) });
      } else if (t.type === 'Sell' || t.type === 'Dividend') {
        cashFlows.push({ amount: Math.abs(t.totalValue), date: new Date(t.date) });
      }
    }
  }

  // 2. Mutual Funds
  const mfTrades = await runLean(MutualFundTrade.find({ user: userObjectId, deletedAt: null }).select('date type totalValue'));
  for (const mf of mfTrades) {
    if (mf.type === 'Buy') {
      cashFlows.push({ amount: -Math.abs(mf.totalValue), date: new Date(mf.date) });
    } else if (mf.type === 'Sell' || mf.type === 'Coupon') {
      cashFlows.push({ amount: Math.abs(mf.totalValue), date: new Date(mf.date) });
    }
  }

  // 3. Gold
  const goldLogs = await runLean(Gold.find({ user: userObjectId, deletedAt: null }).select('date paid sellingPrice sellingDate status weight'));
  for (const g of goldLogs) {
    if (g.paid > 0) {
      cashFlows.push({ amount: -Math.abs(g.paid), date: new Date(g.date) });
    }
    if (g.status === 'sold' && g.sellingPrice > 0 && g.sellingDate) {
      const soldTotal = g.sellingPrice * (g.weight || 1);
      cashFlows.push({ amount: Math.abs(soldTotal), date: new Date(g.sellingDate) });
    }
  }

  // 4. Certificates (AUD2-FUNC-007: include certificate interest payouts & withdrawal redemptions as inflows)
  const certs = await runLean(Certificate.find({ user: userObjectId, deletedAt: null }).select('startDate amount'));
  for (const c of certs) {
    if (c.amount > 0 && c.startDate) {
      cashFlows.push({ amount: -Math.abs(c.amount), date: new Date(c.startDate) });
    }
  }
  const certInflowQuery = Expenditure.find({
    user: userObjectId,
    linkedCertificateId: { $ne: null },
    bridgeDirection: 'inflow',
    deletedAt: null,
  });
  const certInflows = certInflowQuery && typeof certInflowQuery.select === 'function'
    ? await certInflowQuery.select('date transactionValue')
    : [];
  const safeCertInflows = Array.isArray(certInflows) ? certInflows : [];
  for (const exp of safeCertInflows) {
    const val = Number(exp.transactionValue || 0);
    if (val > 0 && exp.date) {
      cashFlows.push({ amount: Math.abs(val), date: new Date(exp.date) });
    }
  }

  // 5. Currency
  const currencies = await runLean(Currency.find({ user: userObjectId, deletedAt: null }).select('date price'));
  const safeCurrencies = Array.isArray(currencies) ? currencies : [];
  for (const cur of safeCurrencies) {
    if (cur.price > 0 && cur.date) {
      cashFlows.push({ amount: -Math.abs(cur.price), date: new Date(cur.date) });
    }
  }

  // 6. Real Estate
  const realEstates = await runLean(RealEstate.find({ user: userObjectId, deletedAt: null }).select('purchaseDate purchasePrice sellingPrice sellingDate status'));
  const safeRealEstates = Array.isArray(realEstates) ? realEstates : [];
  for (const re of safeRealEstates) {
    if (re.purchasePrice > 0 && re.purchaseDate) {
      cashFlows.push({ amount: -Math.abs(re.purchasePrice), date: new Date(re.purchaseDate) });
    }
    if (re.status === 'Sold' && re.sellingPrice > 0 && re.sellingDate) {
      cashFlows.push({ amount: Math.abs(re.sellingPrice), date: new Date(re.sellingDate) });
    }
  }

  // 6b. Fractional Real Estate (all non-deleted positions including status: 'exited' for XIRR accuracy)
  let fracCashFlowDocs = [];
  if (typeof FractionalProperty?.find === 'function') {
    const rawFracCf = await runLean(
      FractionalProperty.find({ user: userObjectId, deletedAt: null })
    );
    fracCashFlowDocs = Array.isArray(rawFracCf) ? rawFracCf : [];
  }
  for (const frac of fracCashFlowDocs) {
    const tranches = Array.isArray(frac.purchases) ? frac.purchases : [];
    const tranchesTotalP = tranches.reduce((sum, p) => sum + Number(p.totalCostInPiastres || 0), 0);
    const initialOutflow =
      frac.fundingType === 'installment'
        ? fromPiastres(frac.downPaymentInPiastres || 0)
        : fromPiastres(Math.max(0, Number(frac.totalContractPriceInPiastres || 0) - tranchesTotalP));
    if (initialOutflow > 0 && frac.purchaseDate) {
      cashFlows.push({ amount: -Math.abs(initialOutflow), date: new Date(frac.purchaseDate) });
    }
    for (const p of tranches) {
      const amt = fromPiastres(p.totalCostInPiastres || 0);
      if (amt > 0 && p.date) {
        cashFlows.push({ amount: -Math.abs(amt), date: new Date(p.date) });
      }
    }
    for (const inst of frac.installments || []) {
      if (inst.status === 'paid' && inst.amountInPiastres > 0) {
        cashFlows.push({
          amount: -Math.abs(fromPiastres(inst.amountInPiastres)),
          date: new Date(inst.paidDate || inst.dueDate),
        });
      }
    }
    for (const r of frac.rentalPayouts || []) {
      if (r.netPayoutInPiastres > 0 && r.date) {
        cashFlows.push({
          amount: Math.abs(fromPiastres(r.netPayoutInPiastres)),
          date: new Date(r.date),
        });
      }
    }
    for (const ex of frac.exits || []) {
      if (ex.netProceedsInPiastres > 0 && ex.date) {
        cashFlows.push({
          amount: Math.abs(fromPiastres(ex.netProceedsInPiastres)),
          date: new Date(ex.date),
        });
      }
    }
  }

  // 7. Terminal Portfolio Valuation (Today's positive valuation)
  if (totalTerminalValue > 0) {
    cashFlows.push({
      amount: totalTerminalValue,
      date: new Date(),
    });
  }

  return cashFlows;
}

/**
 * Calculates Realized P&L from historical closed trades, sold gold, and sold real estate
 */
async function getRealizedPnL(effectiveUserId, { costBasisMethod: methodOverride = null } = {}) {
  const userObjectId = new mongoose.Types.ObjectId(effectiveUserId);

  // Closed & partially sold stock positions (evaluated using user's costBasisMethod)
  const userDoc = await runLean(User.findById(userObjectId).select('costBasisMethod'));
  const costBasisMethod = methodOverride || userDoc?.costBasisMethod || 'average';

  const corporateActions = await runLean(CorporateAction.find({ user: userObjectId, deletedAt: null }));
  const rawTrades = await runLean(Trade.find({ user: userObjectId, deletedAt: null }).sort({ date: 1, createdAt: 1 }));
  const adjustedTrades = applyCorporateActions(rawTrades, corporateActions);

  const stockGroupMap = new Map();
  for (const t of adjustedTrades) {
    const groupSymbol = t.underlyingStockCode || t.stockCode;
    if (!groupSymbol) continue;
    const iter = t.iteration !== undefined && t.iteration !== null ? t.iteration : 0;
    const key = `${t.broker}_${groupSymbol}_${iter}`;
    if (!stockGroupMap.has(key)) {
      stockGroupMap.set(key, []);
    }
    stockGroupMap.get(key).push(t);
  }

  let stockRealizedPnL = 0;
  for (const groupTrades of stockGroupMap.values()) {
    const costResult = calculateCostBasis(groupTrades, costBasisMethod);
    // AUD2-FUNC-017 & W5a: Include dividend income and rights realized P&L even when zero shares have been sold
    if (
      costResult.totalSharesSold > 0 ||
      costResult.totalDividendValue > 0 ||
      (costResult.rightsSummary && costResult.rightsSummary.rightsRealizedPL !== 0)
    ) {
      stockRealizedPnL += costResult.totalRealizedReturn;
    }
  }

  // Sold gold profit
  const goldSold = await Gold.aggregate([
    { $match: { user: userObjectId, deletedAt: null, status: 'sold' } },
    {
      $group: {
        _id: null,
        totalPaid: { $sum: '$paid' },
        totalSell: { $sum: { $multiply: ['$sellingPrice', '$weight'] } },
      },
    },
  ]);

  const goldRealizedPnL =
    goldSold && goldSold.length > 0 && goldSold[0].totalSell ? goldSold[0].totalSell - goldSold[0].totalPaid : 0;

  // Sold real estate profit
  const realEstateSold = await RealEstate.aggregate([
    { $match: { user: userObjectId, deletedAt: null, status: 'Sold' } },
    {
      $group: {
        _id: null,
        totalPaid: { $sum: '$purchasePrice' },
        totalSell: { $sum: '$sellingPrice' },
      },
    },
  ]);

  const realEstateRealizedPnL =
    realEstateSold && realEstateSold.length > 0 && realEstateSold[0].totalSell
      ? realEstateSold[0].totalSell - realEstateSold[0].totalPaid
      : 0;

  // Fractional Real Estate realized P&L + SAFE net rental income (including status: 'exited')
  let fractionalRealizedPnL = 0;
  if (typeof FractionalProperty?.find === 'function') {
    const rawFracPnl = await runLean(
      FractionalProperty.find({ user: userObjectId, deletedAt: null })
    );
    const safeFracPnl = Array.isArray(rawFracPnl) ? rawFracPnl : [];
    for (const frac of safeFracPnl) {
      const m = computeFractionalMetrics(frac).metrics;
      fractionalRealizedPnL += m.realizedPnL + m.cumulativeNetRent;
    }
  }

  // Mutual Fund realized P&L (sells + coupons via costBasisEngine, AUD2-FUNC-006)
  const rawMfTrades = await runLean(MutualFundTrade.find({ user: userObjectId, deletedAt: null }).sort({ date: 1, createdAt: 1 }));
  const mfGroupMap = new Map();
  for (const t of rawMfTrades) {
    if (!t.code) continue;
    if (!mfGroupMap.has(t.code)) {
      mfGroupMap.set(t.code, []);
    }
    mfGroupMap.get(t.code).push({
      _id: t._id,
      date: t.date,
      type: t.type === 'Coupon' ? 'Dividend' : t.type,
      shares: t.type === 'Coupon' ? 0 : Number(t.units || 0),
      price: Number(t.price || 0),
      totalValue: Number(t.totalValue || 0),
      fees: Number(t.fees || 0),
    });
  }

  let mfRealizedPnL = 0;
  for (const mfTrades of mfGroupMap.values()) {
    const costResult = calculateCostBasis(mfTrades, costBasisMethod);
    if (costResult.totalSharesSold > 0 || costResult.totalDividendValue > 0) {
      mfRealizedPnL += costResult.totalRealizedReturn;
    }
  }

  return Number(
    (stockRealizedPnL + mfRealizedPnL + goldRealizedPnL + realEstateRealizedPnL + fractionalRealizedPnL).toFixed(2)
  );
}

/**
 * Calculates net stock top ups (total top ups minus withdraws)
 */
async function getStockNetTopUps(effectiveUserId) {
  const userObjectId = new mongoose.Types.ObjectId(effectiveUserId);
  const tradeAgg = await Trade.aggregate([
    { $match: { user: userObjectId, deletedAt: null } },
    {
      $group: {
        _id: null,
        topUps: { $sum: { $cond: [{ $eq: ['$type', 'TopUp'] }, '$totalValue', 0] } },
        withdraws: { $sum: { $cond: [{ $eq: ['$type', 'Withdraw'] }, '$totalValue', 0] } },
      },
    },
  ]);

  if (tradeAgg && tradeAgg.length > 0) {
    const net = (tradeAgg[0].topUps || 0) - (tradeAgg[0].withdraws || 0);
    // AUD2-FUNC-017: Never fall back to gross topUps when net <= 0
    return Math.max(0, net);
  }
  return 0;
}

/**
 * Calculates uninvested broker wallet cash across brokers with TopUp activity.
 * Net Cash = max(0, TopUps - Withdraws - Buys + Sells + CashDividends)
 */
async function getNetBrokerCash(effectiveUserId) {
  const userObjectId = new mongoose.Types.ObjectId(effectiveUserId);
  const trades = await runLean(Trade.find({ user: userObjectId, deletedAt: null }).select('broker type totalValue'));

  const brokerTotals = {};
  for (const t of trades) {
    const broker = t.broker || 'Default';
    if (!brokerTotals[broker]) {
      brokerTotals[broker] = { hasTopUp: false, topUps: 0, withdraws: 0, buys: 0, sells: 0, dividends: 0 };
    }
    const b = brokerTotals[broker];
    const val = Number(t.totalValue || 0);
    if (t.type === 'TopUp') {
      b.hasTopUp = true;
      b.topUps += val;
    } else if (t.type === 'Withdraw') {
      b.hasTopUp = true;
      b.withdraws += val;
    } else if (t.type === 'Buy' || t.type === 'RightsBuy' || t.type === 'RightsExercise') {
      b.buys += val;
    } else if (t.type === 'Sell' || t.type === 'RightsSell') {
      b.sells += val;
    } else if (t.type === 'Dividend') {
      b.dividends += val;
    }
  }

  let totalNetCash = 0;
  for (const broker of Object.keys(brokerTotals)) {
    const b = brokerTotals[broker];
    if (b.hasTopUp) {
      const brokerCash = Math.max(0, b.topUps - b.withdraws - b.buys + b.sells + b.dividends);
      totalNetCash += brokerCash;
    }
  }

  return Number(totalNetCash.toFixed(2));
}

/**
 * Calculates Asset Allocation Breakdown (Invested vs Current Valuation)
 * Uses total stock top-up for Stock invested capital if available.
 */
function calculateAssetAllocation(holdings, { stockTopUps = 0 } = {}) {
  const allocationMap = {};
  let totalInvested = 0;
  let totalCurrentValue = 0;

  for (const h of holdings) {
    const type = h.assetType || 'Other';
    if (!allocationMap[type]) {
      allocationMap[type] = {
        assetType: type,
        investedAmount: 0,
        currentValue: 0,
        count: 0,
      };
    }
    allocationMap[type].investedAmount += h.totalCost || 0;
    allocationMap[type].currentValue += h.currentValue || 0;
    allocationMap[type].count += 1;

    totalCurrentValue += h.currentValue || 0;
  }

  // If stockTopUps is provided and > 0, set Stock invested capital to total stock top-up
  if (stockTopUps > 0) {
    if (allocationMap['Stock']) {
      allocationMap['Stock'].investedAmount = stockTopUps;
    } else {
      allocationMap['Stock'] = {
        assetType: 'Stock',
        investedAmount: stockTopUps,
        currentValue: 0,
        count: 0,
      };
    }
  }

  // Compute totalInvested across all asset classes
  for (const key of Object.keys(allocationMap)) {
    totalInvested += allocationMap[key].investedAmount;
  }

  const allocationList = Object.values(allocationMap).map((item) => ({
    assetType: item.assetType,
    investedAmount: Number(item.investedAmount.toFixed(2)),
    currentValue: Number(item.currentValue.toFixed(2)),
    count: item.count,
    investedPercentage:
      totalInvested > 0 ? Number(((item.investedAmount / totalInvested) * 100).toFixed(1)) : 0,
    currentPercentage:
      totalCurrentValue > 0 ? Number(((item.currentValue / totalCurrentValue) * 100).toFixed(1)) : 0,
  }));

  return {
    allocations: allocationList,
    totalInvested: Number(totalInvested.toFixed(2)),
    totalCurrentValue: Number(totalCurrentValue.toFixed(2)),
  };
}

/**
 * High-level unified portfolio summary with caching.
 */
async function getPortfolioSummary(effectiveUserId, { forceRefresh = false, costBasisMethod = null } = {}) {
  const cacheKey = costBasisMethod
    ? `${effectiveUserId.toString()}_${costBasisMethod}`
    : effectiveUserId.toString();
  const cached = userPortfolioCache.get(cacheKey);

  if (!forceRefresh && cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return { ...cached.data, isCached: true };
  }

  const [holdings, realizedPnL, stockTopUps, netBrokerCash] = await Promise.all([
    getAllHoldings(effectiveUserId, { forceRefresh, costBasisMethod }),
    getRealizedPnL(effectiveUserId, { costBasisMethod }),
    getStockNetTopUps(effectiveUserId),
    getNetBrokerCash(effectiveUserId),
  ]);
  const allocationData = calculateAssetAllocation(holdings, { stockTopUps });

  const totalInvested = allocationData.totalInvested;
  const totalCurrentValue = allocationData.totalCurrentValue;

  // AUD2-FUNC-007: Exclude salary Bank/Cash/Prepaid (assetType === 'Cash') from XIRR/ROI terminal value
  const investedHoldings = holdings.filter((h) => h.assetType !== 'Cash');
  const investedAllocation = calculateAssetAllocation(investedHoldings, { stockTopUps });
  const investedTerminalValue = investedAllocation.totalCurrentValue + netBrokerCash;

  const roiData = calculateROI(investedAllocation.totalInvested, investedAllocation.totalCurrentValue, realizedPnL);
  const netWorthService = require('../services/netWorthService');
  const [cashFlows, canonicalData] = await Promise.all([
    getPortfolioCashFlows(effectiveUserId, investedTerminalValue),
    netWorthService.computeCanonicalNetWorth(effectiveUserId, {
      forceRefresh,
      holdings,
      netBrokerCash,
    }),
  ]);
  const xirrData = calculateXIRR(cashFlows);
  const legacyNetWorth = Number((totalCurrentValue + netBrokerCash).toFixed(2));
  const useCanonical = netWorthService.isCanonicalNetWorthEnabled();
  if (!useCanonical) {
    await netWorthService.recordShadowComparison({
      surface: 'portfolio_summary',
      legacyNetWorth,
      canonicalNetWorth: canonicalData.netWorth,
    });
  }

  // Determine overall price health status
  const hasStale = holdings.some((h) => h.priceStatus === 'stale');
  const priceHealth = hasStale ? 'stale' : 'live';

  const summary = {
    totalInvested,
    totalCurrentValue,
    netBrokerCash,
    netWorth: useCanonical ? canonicalData.netWorth : legacyNetWorth,
    canonicalNetWorth: canonicalData.netWorth,
    canonicalNetWorthDetails: canonicalData,
    unrealizedPnL: roiData.unrealizedPnL,
    realizedPnL,
    totalPnL: roiData.totalGain,
    roiPercentage: roiData.roi,
    xirr: xirrData.xirr,
    xirrMessage: xirrData.message,
    priceHealth,
    holdingsCount: holdings.length,
    holdings,
    allocations: allocationData.allocations,
    lastCalculatedAt: new Date(),
  };

  userPortfolioCache.set(cacheKey, { data: summary, timestamp: Date.now() });

  return { ...summary, isCached: false };
}

module.exports = {
  getAllHoldings,
  getPortfolioSummary,
  getPortfolioCashFlows,
  getNetBrokerCash,
  getRealizedPnL,
  calculateAssetAllocation,
  getStockNetTopUps,
  invalidatePortfolioCache,
};
