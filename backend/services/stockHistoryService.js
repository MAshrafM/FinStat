// backend/services/stockHistoryService.js
const StockHistoryCache = require('../models/StockHistoryCache');
const StockWatchlist = require('../models/StockWatchlist');
const Trade = require('../models/Trade');
const { normalizeEgxTicker, buildYahooV8ChartUrl } = require('../utils/tickerNormalizer');
const { logger } = require('../utils/logger');

const FETCH_DEADLINE_MS = 3500;
const FRESH_TTL_MS = 24 * 60 * 60 * 1000; // 24h
const DEFAULT_CRON_MAX_TICKERS = 20;

function toUtcDateKey(epochSeconds) {
  const d = new Date(epochSeconds * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function round4(val) {
  return Math.round(Number(val) * 10000) / 10000;
}

/**
 * Parses a Yahoo v8 chart JSON payload into sorted, deduplicated `{ date, close, adjclose }` bars.
 */
function parseYahooDualPriceBars(payload) {
  const result = payload?.chart?.result?.[0];
  if (!result || !Array.isArray(result.timestamp)) return [];

  const timestamps = result.timestamp;
  const rawCloses = result.indicators?.quote?.[0]?.close || [];
  const adjCloses = result.indicators?.adjclose?.[0]?.adjclose || [];

  const byDate = new Map();
  for (let i = 0; i < timestamps.length; i += 1) {
    const ts = timestamps[i];
    const close = rawCloses[i];
    const adj = Number.isFinite(adjCloses[i]) ? adjCloses[i] : close;
    if (!Number.isFinite(ts) || !Number.isFinite(close) || close <= 0 || !Number.isFinite(adj) || adj <= 0) {
      continue;
    }
    byDate.set(toUtcDateKey(ts), { close: round4(close), adjclose: round4(adj) });
  }

  return Array.from(byDate.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, vals]) => ({ date, close: vals.close, adjclose: vals.adjclose }));
}

async function fetchYahooStockBars(yahooSymbol, range = '1y', fetcher = null) {
  const url = buildYahooV8ChartUrl(yahooSymbol, range);
  const effectiveFetch = fetcher || global.fetch;
  if (typeof effectiveFetch !== 'function') {
    throw new Error('Global fetch is unavailable for stock history sync');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_DEADLINE_MS);
  try {
    const response = await effectiveFetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; FinStat/1.0)',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!response || !response.ok) {
      throw new Error(`Yahoo v8 HTTP ${response ? response.status : 'unknown'} for ${yahooSymbol}`);
    }
    const json = await response.json();
    return parseYahooDualPriceBars(json);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches and caches 1Y dual-price (`close` + `adjclose`) history for a canonical EGX ticker.
 * Never throws on upstream failure — falls back to durable `stale` or `unavailable` cache.
 */
async function fetchAndCacheStockHistory(rawTicker, { fetcher = null, range = '1y', force = false } = {}) {
  // Strictly validates & separates stockCode vs providerSymbols.yahoo (throws 400 on SSRF)
  const { stockCode, providerSymbols } = normalizeEgxTicker(rawTicker);
  const now = new Date();

  const existing = await StockHistoryCache.findOne({ stockCode }).lean();
  const isFresh =
    existing &&
    existing.lastSyncedAt &&
    now.getTime() - new Date(existing.lastSyncedAt).getTime() <= FRESH_TTL_MS &&
    Array.isArray(existing.bars) &&
    existing.bars.length > 0 &&
    existing.status !== 'stale' &&
    existing.status !== 'unavailable';

  if (isFresh && !force) {
    return existing;
  }

  // Skip live external Yahoo calls in NODE_ENV==='test' unless a fetcher override is injected
  if (process.env.NODE_ENV === 'test' && !fetcher && !force) {
    if (existing) return existing;
    return {
      stockCode,
      providerSymbols,
      currency: 'EGP',
      source: 'yahoo_v8',
      status: 'unavailable',
      priceTimestamp: null,
      lastSyncedAt: null,
      bars: [],
    };
  }

  try {
    const bars = await fetchYahooStockBars(providerSymbols.yahoo, range, fetcher);
    if (bars.length > 0) {
      const status = bars.length >= 200 ? 'fresh' : 'degraded';
      const updated = await StockHistoryCache.findOneAndUpdate(
        { stockCode },
        {
          $set: {
            providerSymbols,
            currency: 'EGP',
            source: 'yahoo_v8',
            status,
            priceTimestamp: now,
            lastSyncedAt: now,
            bars,
          },
        },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
      ).lean();
      return updated;
    }
  } catch (err) {
    logger.warn({ module: 'stockHistoryService', stockCode, err: err.message }, 'Stock history upstream fetch failed');
  }

  // Durable fallback on 429/timeout/empty response
  if (existing && Array.isArray(existing.bars) && existing.bars.length > 0) {
    const staleDoc = await StockHistoryCache.findOneAndUpdate(
      { stockCode },
      { $set: { status: 'stale' } },
      { returnDocument: 'after' }
    ).lean();
    return staleDoc;
  }

  const unavailDoc = await StockHistoryCache.findOneAndUpdate(
    { stockCode },
    {
      $setOnInsert: {
        providerSymbols,
        currency: 'EGP',
        source: 'yahoo_v8',
        bars: [],
      },
      $set: { status: 'unavailable' },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  ).lean();
  return unavailDoc;
}

/**
 * Bounded cron sync: refreshes at most `maxTickers` (default 20) stale/missing EGX tickers across
 * all users' watchlists & held trades. Skips live Yahoo calls under NODE_ENV==='test' unless `fetcher` passed.
 */
async function syncStaleStockHistories({
  maxTickers = DEFAULT_CRON_MAX_TICKERS,
  fetcher = null,
  delayMs = null,
} = {}) {
  if (process.env.NODE_ENV === 'test' && !fetcher) {
    return { skipped: true, reason: 'test_env', syncedCount: 0, syncedTickers: [] };
  }

  const cap = Math.min(20, Math.max(1, Number(maxTickers) || DEFAULT_CRON_MAX_TICKERS));
  const [watchlistCodes, tradeCodes] = await Promise.all([
    StockWatchlist.distinct('stockCode'),
    Trade.distinct('stockCode', { deletedAt: null, type: { $in: ['Buy', 'RightsExercise'] } }),
  ]);

  const candidateCodes = new Set();
  for (const raw of [...watchlistCodes, ...tradeCodes]) {
    try {
      const { stockCode } = normalizeEgxTicker(raw);
      candidateCodes.add(stockCode);
    } catch {
      // Ignore malformed legacy/cash symbols
    }
  }

  const allCodes = Array.from(candidateCodes);
  if (allCodes.length === 0) {
    return { skipped: false, syncedCount: 0, syncedTickers: [] };
  }

  const cutoff = new Date(Date.now() - FRESH_TTL_MS);
  const freshDocs = await StockHistoryCache.find({
    stockCode: { $in: allCodes },
    status: { $in: ['fresh', 'degraded'] },
    lastSyncedAt: { $gte: cutoff },
  })
    .select('stockCode')
    .lean();
  const freshSet = new Set(freshDocs.map((d) => d.stockCode));

  const staleBatch = allCodes.filter((c) => !freshSet.has(c)).slice(0, cap);
  const effectiveDelay = delayMs !== null ? delayMs : process.env.NODE_ENV === 'test' ? 0 : 100;
  const syncedTickers = [];

  for (let i = 0; i < staleBatch.length; i += 1) {
    const code = staleBatch[i];
    try {
      await fetchAndCacheStockHistory(code, { fetcher, force: true });
      syncedTickers.push(code);
    } catch (err) {
      logger.warn({ module: 'stockHistoryService', stockCode: code, err: err.message }, 'Cron stock history sync error');
    }
    if (effectiveDelay > 0 && i < staleBatch.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, effectiveDelay));
    }
  }

  return {
    skipped: false,
    syncedCount: syncedTickers.length,
    syncedTickers,
  };
}

module.exports = {
  parseYahooDualPriceBars,
  fetchAndCacheStockHistory,
  syncStaleStockHistories,
};
