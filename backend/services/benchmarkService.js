// backend/services/benchmarkService.js
const mongoose = require('mongoose');
const BenchmarkHistory = require('../models/BenchmarkHistory');
const { logger } = require('../utils/logger');

// Fixed hardcoded Yahoo v8 host (zero SSRF surface — no user-supplied URLs or symbols)
const YAHOO_V8_BASE_URL = 'https://query1.finance.yahoo.com/v8/finance/chart/';
const ALLOWED_YAHOO_SYMBOLS = Object.freeze({
  GOLD_FUTURES: 'GC=F',
  USD_EGP: 'EGP=X',
});
const TROY_OUNCE_IN_GRAMS = 31.1035;
const FETCH_DEADLINE_MS = 3500;
const STALE_THRESHOLD_MS = 36 * 60 * 60 * 1000; // 36h

const BENCHMARK_META = Object.freeze({
  GOLD_24K_EGP: {
    symbol: 'GOLD_24K_EGP',
    label: 'COMEX Gold Futures–Derived EGP per Gram (24K Equivalent)',
    disclaimer:
      'Indicative international benchmark derived from COMEX Gold Futures (GC=F / 31.1035) × USD/EGP (EGP=X); excludes local Egyptian retail premiums and making charges.',
    currency: 'EGP',
  },
  USD_EGP: {
    symbol: 'USD_EGP',
    label: 'USD/EGP Exchange Rate',
    disclaimer: 'Indicative USD/EGP market rate from Yahoo Finance (EGP=X).',
    currency: 'EGP',
  },
});

const EGX30_DEFERRED_METADATA = Object.freeze({
  symbol: 'EGX30',
  label: 'EGX30 Index',
  status: 'deferred',
  reason:
    'Deferred per Q1: live Yahoo v8 probe (^CASE30) returned only 1 historical bar; awaiting a verified reliable free daily EGX30 source.',
  series: [],
  cumulativeReturnPct: null,
});

const RANGE_DAYS = Object.freeze({
  '30d': 30,
  '90d': 90,
  '1y': 365,
  all: null,
});

function toUtcDateKey(epochSeconds) {
  const d = new Date(epochSeconds * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function round2(val) {
  return Math.round(Number(val) * 100) / 100;
}

/**
 * Parses a Yahoo Finance v8 chart JSON payload into sorted, deduplicated `{ date, close }` bars.
 */
function parseYahooV8Chart(payload) {
  const result = payload?.chart?.result?.[0];
  if (!result || !Array.isArray(result.timestamp)) return [];

  const timestamps = result.timestamp;
  const quoteCloses = result.indicators?.quote?.[0]?.close || [];
  const adjCloses = result.indicators?.adjclose?.[0]?.adjclose || [];

  const byDate = new Map();
  for (let i = 0; i < timestamps.length; i += 1) {
    const ts = timestamps[i];
    const rawClose = Number.isFinite(adjCloses[i]) ? adjCloses[i] : quoteCloses[i];
    if (!Number.isFinite(ts) || !Number.isFinite(rawClose) || rawClose <= 0) continue;
    byDate.set(toUtcDateKey(ts), rawClose);
  }

  return Array.from(byDate.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, close]) => ({ date, close }));
}

/**
 * Fetches a hardcoded Yahoo v8 symbol with a strict 3.5s AbortController deadline.
 */
async function fetchYahooSeries(symbol, range = '1y', fetcher = null) {
  if (!Object.values(ALLOWED_YAHOO_SYMBOLS).includes(symbol)) {
    throw new Error(`Unsupported benchmark symbol: ${symbol}`);
  }

  const url = `${YAHOO_V8_BASE_URL}${encodeURIComponent(symbol)}?range=${encodeURIComponent(range)}&interval=1d`;
  const effectiveFetch = fetcher || global.fetch;
  if (typeof effectiveFetch !== 'function') {
    throw new Error('Global fetch is unavailable for benchmark sync');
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
      throw new Error(`Yahoo v8 HTTP ${response ? response.status : 'unknown'} for ${symbol}`);
    }
    const json = await response.json();
    return parseYahooV8Chart(json);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Combines GC=F (USD per troy ounce) and EGP=X (EGP per USD) into EGP per 24K gram bars (2dp).
 * Uses exact date match or nearest prior EGP=X observation within 7 days.
 */
function buildGold24kEgpBars(goldUsdBars, usdEgpBars) {
  if (!Array.isArray(goldUsdBars) || !Array.isArray(usdEgpBars) || goldUsdBars.length === 0 || usdEgpBars.length === 0) {
    return [];
  }

  const fxMap = new Map(usdEgpBars.map((b) => [b.date, b.close]));
  const fxDates = usdEgpBars.map((b) => b.date);

  const findFxRate = (dateStr) => {
    if (fxMap.has(dateStr)) return fxMap.get(dateStr);
    // Walk backwards to nearest prior FX bar within 7 calendar days
    const targetMs = Date.parse(`${dateStr}T00:00:00Z`);
    for (let i = fxDates.length - 1; i >= 0; i -= 1) {
      const candidate = fxDates[i];
      if (candidate <= dateStr) {
        const diffDays = (targetMs - Date.parse(`${candidate}T00:00:00Z`)) / (24 * 60 * 60 * 1000);
        if (diffDays <= 7) return fxMap.get(candidate);
        break;
      }
    }
    return null;
  };

  const result = [];
  for (const gBar of goldUsdBars) {
    const fxRate = findFxRate(gBar.date);
    if (!Number.isFinite(fxRate) || fxRate <= 0) continue;
    const egpPerGram = round2((gBar.close / TROY_OUNCE_IN_GRAMS) * fxRate);
    if (egpPerGram > 0) {
      result.push({ date: gBar.date, close: egpPerGram });
    }
  }
  return result;
}

/**
 * Syncs global BenchmarkHistory (`GOLD_24K_EGP`, `USD_EGP`) from Yahoo Finance v8.
 * Skips live network calls in NODE_ENV==='test' unless a custom `fetcher` or `force: true` is passed.
 */
async function syncBenchmarks({ fetcher = null, range = '1y', force = false } = {}) {
  if (process.env.NODE_ENV === 'test' && !fetcher && !force) {
    return {
      skipped: true,
      reason: 'test_env',
      syncedSymbols: [],
      errors: [],
    };
  }

  const now = new Date();
  const syncedSymbols = [];
  const errors = [];

  let usdBars = [];
  let goldUsdBars = [];

  try {
    usdBars = await fetchYahooSeries(ALLOWED_YAHOO_SYMBOLS.USD_EGP, range, fetcher);
  } catch (err) {
    errors.push({ symbol: 'USD_EGP', message: err.message });
    logger.warn({ module: 'benchmarkService', symbol: 'USD_EGP', err: err.message }, 'Failed to fetch USD_EGP benchmark');
  }

  try {
    goldUsdBars = await fetchYahooSeries(ALLOWED_YAHOO_SYMBOLS.GOLD_FUTURES, range, fetcher);
  } catch (err) {
    errors.push({ symbol: 'GOLD_24K_EGP', message: err.message });
    logger.warn({ module: 'benchmarkService', symbol: 'GOLD_24K_EGP', err: err.message }, 'Failed to fetch GC=F benchmark');
  }

  // Persist USD_EGP
  if (usdBars.length > 0) {
    const roundedUsdBars = usdBars.map((b) => ({ date: b.date, close: round2(b.close) }));
    await BenchmarkHistory.findOneAndUpdate(
      { symbol: 'USD_EGP' },
      {
        $set: {
          label: BENCHMARK_META.USD_EGP.label,
          currency: 'EGP',
          source: 'yahoo_v8',
          status: 'fresh',
          lastSyncedAt: now,
          bars: roundedUsdBars,
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
    syncedSymbols.push('USD_EGP');
  } else {
    const existingUsd = await BenchmarkHistory.findOne({ symbol: 'USD_EGP' });
    if (existingUsd && Array.isArray(existingUsd.bars) && existingUsd.bars.length > 0) {
      existingUsd.status = 'stale';
      await existingUsd.save();
    } else {
      await BenchmarkHistory.findOneAndUpdate(
        { symbol: 'USD_EGP' },
        {
          $setOnInsert: {
            label: BENCHMARK_META.USD_EGP.label,
            currency: 'EGP',
            source: 'yahoo_v8',
            bars: [],
          },
          $set: { status: 'unavailable' },
        },
        { upsert: true }
      );
    }
  }

  // Persist GOLD_24K_EGP (use fetched USD bars, or fallback to stored USD_EGP bars if USD fetch failed)
  let effectiveUsdBars = usdBars;
  if (effectiveUsdBars.length === 0) {
    const cachedUsd = await BenchmarkHistory.findOne({ symbol: 'USD_EGP' }).lean();
    if (cachedUsd?.bars?.length > 0) {
      effectiveUsdBars = cachedUsd.bars;
    }
  }

  const gold24kBars = buildGold24kEgpBars(goldUsdBars, effectiveUsdBars);
  if (gold24kBars.length > 0) {
    await BenchmarkHistory.findOneAndUpdate(
      { symbol: 'GOLD_24K_EGP' },
      {
        $set: {
          label: BENCHMARK_META.GOLD_24K_EGP.label,
          currency: 'EGP',
          source: 'yahoo_v8',
          status: 'fresh',
          lastSyncedAt: now,
          bars: gold24kBars,
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
    syncedSymbols.push('GOLD_24K_EGP');
  } else {
    const existingGold = await BenchmarkHistory.findOne({ symbol: 'GOLD_24K_EGP' });
    if (existingGold && Array.isArray(existingGold.bars) && existingGold.bars.length > 0) {
      existingGold.status = 'stale';
      await existingGold.save();
    } else {
      await BenchmarkHistory.findOneAndUpdate(
        { symbol: 'GOLD_24K_EGP' },
        {
          $setOnInsert: {
            label: BENCHMARK_META.GOLD_24K_EGP.label,
            currency: 'EGP',
            source: 'yahoo_v8',
            bars: [],
          },
          $set: { status: 'unavailable' },
        },
        { upsert: true }
      );
    }
  }

  return {
    skipped: false,
    syncedSymbols,
    errors,
    syncedAt: now.toISOString(),
  };
}

function formatBenchmarkPayload(symbolKey, doc, cutoffDate, now) {
  const meta = BENCHMARK_META[symbolKey];
  if (!doc || !Array.isArray(doc.bars) || doc.bars.length === 0) {
    return {
      symbol: meta.symbol,
      label: meta.label,
      disclaimer: meta.disclaimer,
      currency: meta.currency,
      status: 'unavailable',
      lastSyncedAt: doc?.lastSyncedAt || null,
      series: [],
      cumulativeReturnPct: null,
    };
  }

  const filtered = cutoffDate
    ? doc.bars.filter((b) => b.date >= cutoffDate)
    : doc.bars;

  const isExpired =
    !doc.lastSyncedAt || now.getTime() - new Date(doc.lastSyncedAt).getTime() > STALE_THRESHOLD_MS;
  const effectiveStatus =
    doc.status === 'unavailable' ? 'unavailable' : doc.status === 'stale' || isExpired ? 'stale' : 'fresh';

  if (filtered.length === 0) {
    return {
      symbol: meta.symbol,
      label: meta.label,
      disclaimer: meta.disclaimer,
      currency: meta.currency,
      status: effectiveStatus,
      lastSyncedAt: doc.lastSyncedAt || null,
      series: [],
      cumulativeReturnPct: null,
    };
  }

  const baseClose = filtered[0].close;
  const series = filtered.map((b) => ({
    date: b.date,
    close: round2(b.close),
    cumulativeReturnPct:
      baseClose > 0 ? round2(((b.close - baseClose) / baseClose) * 100) : 0,
  }));

  return {
    symbol: meta.symbol,
    label: meta.label,
    disclaimer: meta.disclaimer,
    currency: meta.currency,
    status: effectiveStatus,
    lastSyncedAt: doc.lastSyncedAt || null,
    series,
    cumulativeReturnPct: series[series.length - 1].cumulativeReturnPct,
  };
}

/**
 * Returns global benchmark series (`gold24kEgp`, `usdEgp`, `egx30: deferred`) sliced to `range`.
 */
async function getBenchmarkSeries(range = '90d', now = new Date()) {
  const normalizedRange = Object.prototype.hasOwnProperty.call(RANGE_DAYS, range) ? range : '90d';
  const daysBack = RANGE_DAYS[normalizedRange];
  const cutoffDate =
    daysBack !== null
      ? toUtcDateKey(Math.floor((now.getTime() - daysBack * 24 * 60 * 60 * 1000) / 1000))
      : null;

  const docs = await BenchmarkHistory.find({
    symbol: { $in: ['GOLD_24K_EGP', 'USD_EGP'] },
  }).lean();

  const bySymbol = new Map(docs.map((d) => [d.symbol, d]));

  return {
    gold24kEgp: formatBenchmarkPayload('GOLD_24K_EGP', bySymbol.get('GOLD_24K_EGP'), cutoffDate, now),
    usdEgp: formatBenchmarkPayload('USD_EGP', bySymbol.get('USD_EGP'), cutoffDate, now),
    egx30: { ...EGX30_DEFERRED_METADATA },
  };
}

/**
 * Safe helper for fxService.js: returns sorted GOLD_24K_EGP bars when DB is connected,
 * or empty array on disconnected unit tests / errors (never hangs on buffered queries).
 */
async function getGold24kBenchmarkBarsSafe() {
  if (mongoose.connection.readyState !== 1) return [];
  try {
    const doc = await BenchmarkHistory.findOne({ symbol: 'GOLD_24K_EGP' })
      .select('bars')
      .lean();
    return Array.isArray(doc?.bars) ? doc.bars : [];
  } catch (_err) {
    return [];
  }
}

module.exports = {
  YAHOO_V8_BASE_URL,
  ALLOWED_YAHOO_SYMBOLS,
  TROY_OUNCE_IN_GRAMS,
  BENCHMARK_META,
  EGX30_DEFERRED_METADATA,
  parseYahooV8Chart,
  buildGold24kEgpBars,
  syncBenchmarks,
  getBenchmarkSeries,
  getGold24kBenchmarkBarsSafe,
};
