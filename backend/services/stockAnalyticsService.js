// backend/services/stockAnalyticsService.js
const mongoose = require('mongoose');
const StockWatchlist = require('../models/StockWatchlist');
const StockHistoryCache = require('../models/StockHistoryCache');
const Trade = require('../models/Trade');
const User = require('../models/User');
const portfolioService = require('../utils/portfolioService');
const { normalizeEgxTicker } = require('../utils/tickerNormalizer');
const { fetchAndCacheStockHistory } = require('./stockHistoryService');
const {
  TECHNICAL_SIGNALS_DISCLAIMER,
  computeSmaSeries,
  analyzeStockBars,
} = require('../utils/stockTechnicalMath');
const { BadRequestError, ForbiddenError, NotFoundError } = require('../utils/errors');

const WATCHLIST_MAX_TICKERS = 50;

async function getWatchlist(userId) {
  const userObjectId = new mongoose.Types.ObjectId(userId);
  return StockWatchlist.find({ user: userObjectId }).sort({ createdAt: -1 }).lean();
}

async function addWatchlistTicker({ userId, ticker, notes = '', canModify }) {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const userObjectId = new mongoose.Types.ObjectId(userId);
  const { stockCode, providerSymbols } = normalizeEgxTicker(ticker);

  const existing = await StockWatchlist.findOne({ user: userObjectId, stockCode }).lean();
  if (existing) {
    if (notes !== undefined && notes !== existing.notes) {
      return StockWatchlist.findOneAndUpdate(
        { _id: existing._id },
        { $set: { notes } },
        { returnDocument: 'after' }
      ).lean();
    }
    return existing;
  }

  const currentCount = await StockWatchlist.countDocuments({ user: userObjectId });
  if (currentCount >= WATCHLIST_MAX_TICKERS) {
    throw new BadRequestError(`Watchlist limit reached (maximum ${WATCHLIST_MAX_TICKERS} tickers per account)`);
  }

  const created = await StockWatchlist.create({
    user: userObjectId,
    stockCode,
    providerSymbols,
    notes: notes || '',
  });
  return created.toObject();
}

async function removeWatchlistTicker({ userId, ticker, canModify }) {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const userObjectId = new mongoose.Types.ObjectId(userId);
  const { stockCode } = normalizeEgxTicker(ticker);
  const deleted = await StockWatchlist.findOneAndDelete({ user: userObjectId, stockCode }).lean();
  if (!deleted) {
    throw new NotFoundError(`Watchlist ticker ${stockCode} not found`);
  }
  return deleted;
}

/**
 * Returns deterministic technical signals & trade analytics for all held stocks + user watchlist.
 */
async function getStockTrendsOverview(userId) {
  const userObjectId = new mongoose.Types.ObjectId(userId);

  const [holdings, allTrades, watchlist, userDoc] = await Promise.all([
    portfolioService.getAllHoldings(userId).catch(() => []),
    Trade.find({ user: userObjectId, deletedAt: null }).sort({ date: 1, _id: 1 }).lean(),
    StockWatchlist.find({ user: userObjectId }).sort({ createdAt: -1 }).lean(),
    User.findById(userObjectId).select('costBasisMethod').lean(),
  ]);

  const costBasisMethod = userDoc?.costBasisMethod || 'average';
  const stockHoldings = (Array.isArray(holdings) ? holdings : []).filter((h) => h.assetType === 'Stock');

  // Aggregate held market value & avg cost per canonical stockCode
  const heldByCode = new Map();
  let totalEquitiesMarketValue = 0;
  for (const h of stockHoldings) {
    let stockCode;
    try {
      stockCode = normalizeEgxTicker(h.symbol).stockCode;
    } catch {
      continue;
    }
    const mv = Number(h.currentValue || 0);
    totalEquitiesMarketValue += mv;
    const prev = heldByCode.get(stockCode) || {
      shares: 0,
      marketValue: 0,
      totalCost: 0,
      livePrice: Number(h.currentPrice || 0),
    };
    prev.shares += Number(h.quantity || 0);
    prev.marketValue += mv;
    prev.totalCost += Number(h.totalCost || 0);
    if (Number(h.currentPrice || 0) > 0) prev.livePrice = Number(h.currentPrice);
    heldByCode.set(stockCode, prev);
  }

  const watchlistByCode = new Map(watchlist.map((w) => [w.stockCode, w]));
  const unionCodes = Array.from(new Set([...heldByCode.keys(), ...watchlistByCode.keys()])).sort();

  const cachedDocs = unionCodes.length > 0
    ? await StockHistoryCache.find({ stockCode: { $in: unionCodes } }).lean()
    : [];
  const cacheByCode = new Map(cachedDocs.map((d) => [d.stockCode, d]));

  // Group trades by canonical stockCode (coalescing underlyingStockCode || stockCode)
  const tradesByCode = new Map();
  for (const t of allTrades) {
    const rawCode = t.underlyingStockCode || t.stockCode;
    if (!rawCode) continue;
    let code;
    try {
      code = normalizeEgxTicker(rawCode).stockCode;
    } catch {
      continue;
    }
    if (!tradesByCode.has(code)) tradesByCode.set(code, []);
    tradesByCode.get(code).push(t);
  }

  const items = unionCodes.map((stockCode) => {
    const held = heldByCode.get(stockCode) || null;
    const isHeld = Boolean(held && held.shares > 0);
    const watchDoc = watchlistByCode.get(stockCode) || null;
    const cacheDoc = cacheByCode.get(stockCode) || null;
    const tickerTrades = tradesByCode.get(stockCode) || [];

    const analysis = analyzeStockBars({
      bars: cacheDoc?.bars || [],
      trades: tickerTrades,
      isHeld,
      positionMarketValue: held ? held.marketValue : 0,
      totalEquitiesMarketValue,
      costBasisMethod,
    });

    return {
      stockCode,
      providerSymbols: cacheDoc?.providerSymbols || watchDoc?.providerSymbols || { yahoo: `${stockCode}.CA` },
      isHeld,
      isWatchlisted: Boolean(watchDoc),
      notes: watchDoc?.notes || '',
      shares: held ? Number(held.shares.toFixed(4)) : 0,
      avgCost: held && held.shares > 0 ? Number((held.totalCost / held.shares).toFixed(2)) : null,
      positionMarketValue: held ? Number(held.marketValue.toFixed(2)) : 0,
      historyStatus: cacheDoc?.status || 'unavailable',
      priceTimestamp: cacheDoc?.priceTimestamp || null,
      ...analysis,
    };
  });

  return {
    disclaimer: TECHNICAL_SIGNALS_DISCLAIMER,
    totalEquitiesMarketValue: Number(totalEquitiesMarketValue.toFixed(2)),
    watchlistCount: watchlist.length,
    watchlistLimit: WATCHLIST_MAX_TICKERS,
    items,
  };
}

/**
 * Returns detailed 1Y `adjclose` + `close` chart series, rolling SMAs, transformed trade markers,
 * deterministic signal, and completed-iteration Win Rate for a single EGX ticker.
 */
async function getStockTickerDetail(userId, rawTicker, { fetcher = null } = {}) {
  const { stockCode, providerSymbols } = normalizeEgxTicker(rawTicker);
  const userObjectId = new mongoose.Types.ObjectId(userId);

  const [cacheDoc, holdings, allTrades, userDoc] = await Promise.all([
    fetchAndCacheStockHistory(stockCode, { fetcher }),
    portfolioService.getAllHoldings(userId).catch(() => []),
    Trade.find({
      user: userObjectId,
      deletedAt: null,
      $or: [{ stockCode }, { underlyingStockCode: stockCode }],
    })
      .sort({ date: 1, _id: 1 })
      .lean(),
    User.findById(userObjectId).select('costBasisMethod').lean(),
  ]);

  const costBasisMethod = userDoc?.costBasisMethod || 'average';
  const stockHoldings = (Array.isArray(holdings) ? holdings : []).filter((h) => h.assetType === 'Stock');
  let totalEquitiesMarketValue = 0;
  let positionMarketValue = 0;
  let shares = 0;
  let totalCost = 0;

  for (const h of stockHoldings) {
    const mv = Number(h.currentValue || 0);
    totalEquitiesMarketValue += mv;
    try {
      if (normalizeEgxTicker(h.symbol).stockCode === stockCode) {
        positionMarketValue += mv;
        shares += Number(h.quantity || 0);
        totalCost += Number(h.totalCost || 0);
      }
    } catch {
      // ignore non-stock symbols
    }
  }

  const bars = Array.isArray(cacheDoc?.bars) ? cacheDoc.bars : [];
  const adjCloses = bars.map((b) => b.adjclose);

  const analysis = analyzeStockBars({
    bars,
    trades: allTrades,
    isHeld: shares > 0,
    positionMarketValue,
    totalEquitiesMarketValue,
    costBasisMethod,
  });

  return {
    stockCode,
    providerSymbols,
    historyStatus: cacheDoc?.status || 'unavailable',
    priceTimestamp: cacheDoc?.priceTimestamp || null,
    isHeld: shares > 0,
    shares: Number(shares.toFixed(4)),
    avgCost: shares > 0 ? Number((totalCost / shares).toFixed(2)) : null,
    positionMarketValue: Number(positionMarketValue.toFixed(2)),
    bars,
    smaSeries: {
      sma20: computeSmaSeries(adjCloses, 20),
      sma50: computeSmaSeries(adjCloses, 50),
      sma200: computeSmaSeries(adjCloses, 200),
    },
    ...analysis,
  };
}

module.exports = {
  WATCHLIST_MAX_TICKERS,
  getWatchlist,
  addWatchlistTicker,
  removeWatchlistTicker,
  getStockTrendsOverview,
  getStockTickerDetail,
};
