// backend/utils/marketPriceService.js
const axios = require('axios');
const MarketPriceCache = require('../models/MarketPriceCache');

// In-memory cache store & in-flight coalescer (AUDIT-V3 W1a U4)
const memoryCache = new Map();
const inFlightRequests = new Map();
const DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 minutes
const DEFAULT_DEADLINE_MS = 3500; // Total cold-fetch deadline budget (R1b-3)

const HTTP_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Connection': 'keep-alive',
};

/**
 * Get from in-memory cache if valid
 */
function getFromMemory(key) {
  const cached = memoryCache.get(key);
  if (cached && (Date.now() - cached.timestamp < cached.ttl)) {
    return {
      data: cached.data,
      isLive: true,
      isStale: false,
      priceStatus: 'fresh',
      priceTimestamp: cached.timestamp,
      source: 'memory-cache',
      timestamp: cached.timestamp,
    };
  }
  return null;
}

/**
 * Save to in-memory cache and asynchronously persist to MongoDB.
 * Enforces timestamp overwrite guard so a late/timed-out fetch can never overwrite a newer entry.
 */
async function saveToCache(key, data, source = 'live', ttl = DEFAULT_TTL_MS, fetchedAt = Date.now()) {
  const existing = memoryCache.get(key);
  if (existing && fetchedAt < existing.timestamp) {
    return false;
  }
  const now = fetchedAt;
  memoryCache.set(key, { data, timestamp: now, ttl, source });

  // Asynchronously persist to DB without blocking caller
  try {
    if (MarketPriceCache && MarketPriceCache.findOneAndUpdate) {
      MarketPriceCache.findOneAndUpdate(
        { key },
        { data, source, updatedAt: new Date(now) },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
      ).catch(() => {
        // Silently handle DB caching error if DB is disconnected in tests
      });
    }
  } catch (_e) {
    // Ignore db cache write errors
  }
  return true;
}

/**
 * Fetch fallback from MongoDB or last known memory cache
 */
async function getDurableFallback(key, prefetchedDoc = undefined) {
  // 1. Check if we have an expired memory cache
  const expiredMemory = memoryCache.get(key);
  if (expiredMemory && expiredMemory.data) {
    return {
      data: expiredMemory.data,
      isLive: false,
      isStale: true,
      priceStatus: 'stale',
      priceTimestamp: expiredMemory.timestamp,
      source: 'stale-memory',
      timestamp: expiredMemory.timestamp,
    };
  }

  // 2. Check MongoDB collection (reusing prefetchedDoc from cold-start check when available)
  try {
    let doc = prefetchedDoc;
    if (doc === undefined && MarketPriceCache && MarketPriceCache.findOne) {
      doc = await MarketPriceCache.findOne({ key });
    }
    if (doc && doc.data) {
      const ts = doc.updatedAt ? new Date(doc.updatedAt).getTime() : Date.now();
      return {
        data: doc.data,
        isLive: false,
        isStale: true,
        priceStatus: 'stale',
        priceTimestamp: ts,
        source: 'mongodb-cache',
        timestamp: ts,
      };
    }
  } catch (_err) {
    // DB not reachable
  }

  return null;
}

/**
 * Shared coalesced fetch runner with:
 * - Cold-start fresh MongoDB cache check (avoids blocking serverless cold starts)
 * - In-flight request coalescing per cacheKey
 * - Shared AbortController with total deadlineMs (default 3.5s)
 * - Independent per-subscriber AbortSignal & zero-subscriber upstream abort
 */
async function runCoalescedFetch(
  cacheKey,
  fetcherFn,
  { forceRefresh = false, signal = null, emptyData = [], deadlineMs = DEFAULT_DEADLINE_MS } = {}
) {
  if (signal && signal.aborted) {
    const err = new Error('Aborted');
    err.name = 'AbortError';
    throw err;
  }

  let prefetchedDbDoc;
  if (!forceRefresh) {
    const mem = getFromMemory(cacheKey);
    if (mem) return mem;

    // Cold-start MongoDB fresh-window check (< DEFAULT_TTL_MS)
    try {
      if (MarketPriceCache && MarketPriceCache.findOne) {
        prefetchedDbDoc = await MarketPriceCache.findOne({ key: cacheKey });
        if (prefetchedDbDoc && prefetchedDbDoc.data && prefetchedDbDoc.updatedAt) {
          const ts = new Date(prefetchedDbDoc.updatedAt).getTime();
          if (Date.now() - ts < DEFAULT_TTL_MS) {
            memoryCache.set(cacheKey, { data: prefetchedDbDoc.data, timestamp: ts, ttl: DEFAULT_TTL_MS, source: prefetchedDbDoc.source || 'mongodb-fresh' });
            return {
              data: prefetchedDbDoc.data,
              isLive: true,
              isStale: false,
              priceStatus: 'fresh',
              priceTimestamp: ts,
              source: 'mongodb-fresh',
              timestamp: ts,
            };
          }
        }
      }
    } catch (_e) {
      // Non-fatal: proceed to live fetch
    }
  }

  let entry = !forceRefresh ? inFlightRequests.get(cacheKey) : null;

  if (!entry) {
    const controller = new AbortController();
    const startedAt = Date.now();
    const timer = setTimeout(() => {
      controller.abort();
    }, deadlineMs);
    if (typeof timer.unref === 'function') timer.unref();

    const basePromise = (async () => {
      try {
        const result = await fetcherFn(controller.signal, () => Math.max(200, deadlineMs - (Date.now() - startedAt)));
        if (result) {
          const ts = result.timestamp || Date.now();
          await saveToCache(cacheKey, result.data, result.source || 'live', DEFAULT_TTL_MS, ts);
          return {
            ...result,
            priceStatus: 'fresh',
            priceTimestamp: ts,
            timestamp: ts,
          };
        }
      } catch (_err) {
        // Fall through to durable fallback
      } finally {
        clearTimeout(timer);
        if (inFlightRequests.get(cacheKey) === entry) {
          inFlightRequests.delete(cacheKey);
        }
      }

      const fallback = await getDurableFallback(cacheKey, prefetchedDbDoc);
      if (fallback) return fallback;
      const now = Date.now();
      return {
        data: emptyData,
        isLive: false,
        isStale: true,
        priceStatus: 'unavailable',
        priceTimestamp: now,
        source: 'fallback-empty',
        timestamp: now,
      };
    })();

    entry = { controller, promise: basePromise, subscribers: 0, startedAt };
    if (!forceRefresh) {
      inFlightRequests.set(cacheKey, entry);
    }
  }

  entry.subscribers += 1;

  if (!signal) {
    try {
      return await entry.promise;
    } finally {
      entry.subscribers = Math.max(0, entry.subscribers - 1);
    }
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      entry.subscribers = Math.max(0, entry.subscribers - 1);
      if (entry.subscribers === 0) {
        entry.controller.abort();
        if (inFlightRequests.get(cacheKey) === entry) {
          inFlightRequests.delete(cacheKey);
        }
      }
      const err = new Error('Aborted');
      err.name = 'AbortError';
      reject(err);
    };

    signal.addEventListener('abort', onAbort, { once: true });

    entry.promise.then(
      (res) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        entry.subscribers = Math.max(0, entry.subscribers - 1);
        resolve(res);
      },
      (err) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        entry.subscribers = Math.max(0, entry.subscribers - 1);
        reject(err);
      }
    );
  });
}

/**
 * Get Stock Market Prices
 */
async function getStockPrices({ forceRefresh = false, signal = null, deadlineMs = DEFAULT_DEADLINE_MS } = {}) {
  return runCoalescedFetch(
    'stocks',
    async (upstreamSignal, getRemainingMs) => {
      // Tier 1: Mubasher EGX Live Prices
      try {
        const response = await axios.get('https://english.mubasher.info/api/1/stocks/prices?country=eg', {
          headers: HTTP_HEADERS,
          timeout: Math.min(2200, getRemainingMs()),
          signal: upstreamSignal,
        });
        const data = response.data;
        const isValidPayload = Array.isArray(data)
          ? data.length > 0
          : Boolean(data && ((Array.isArray(data.prices) && data.prices.length > 0) || (Array.isArray(data.data) && data.data.length > 0)));
        if (isValidPayload) {
          return { data, isLive: true, isStale: false, source: 'live', timestamp: Date.now() };
        }
      } catch (_err) {
        if (upstreamSignal.aborted) return null;
      }

      // Tier 2: TradingView Egypt Scanner (Open EGX endpoint)
      try {
        const tvRes = await axios.post(
          'https://scanner.tradingview.com/egypt/scan',
          {
            filter: [{ left: 'exchange', operation: 'equal', right: 'EGX' }],
            options: { lang: 'en' },
            symbols: { query: { types: [] }, tickers: [] },
            columns: ['name', 'close', 'change', 'volume'],
            range: [0, 500],
          },
          {
            headers: {
              ...HTTP_HEADERS,
              'Content-Type': 'application/json',
            },
            timeout: Math.min(2000, getRemainingMs()),
            signal: upstreamSignal,
          }
        );
        const rows = tvRes?.data?.data;
        if (Array.isArray(rows) && rows.length > 0) {
          const normalized = rows
            .filter((row) => row && Array.isArray(row.d) && row.d[0] && Number(row.d[1]) > 0)
            .map((row) => ({
              code: row.d[0],
              symbol: row.d[0],
              value: Number(row.d[1]),
              price: Number(row.d[1]),
              change: row.d[2] != null ? Number(row.d[2]) : 0,
              volume: row.d[3] != null ? Number(row.d[3]) : 0,
            }));
          if (normalized.length > 0) {
            return { data: normalized, isLive: true, isStale: false, source: 'tradingview-live', timestamp: Date.now() };
          }
        }
      } catch (_err) {
        // Fall through to durable fallback
      }
      return null;
    },
    { forceRefresh, signal, emptyData: [], deadlineMs }
  );
}

/**
 * Get Mutual Fund Latest Price
 */
async function getFundPrice(fundName, { forceRefresh = false, signal = null, deadlineMs = DEFAULT_DEADLINE_MS } = {}) {
  if (!fundName) {
    const now = Date.now();
    return { data: null, isLive: false, isStale: false, priceStatus: 'unavailable', priceTimestamp: now, source: 'invalid-name', timestamp: now };
  }

  const cacheKey = `fund_${fundName.trim().toLowerCase()}`;
  return runCoalescedFetch(
    cacheKey,
    async (upstreamSignal, getRemainingMs) => {
      const response = await axios.get(`https://english.mubasher.info/api/1/funds?country=eg&name=${encodeURIComponent(fundName)}`, {
        headers: HTTP_HEADERS,
        timeout: Math.min(3000, getRemainingMs()),
        signal: upstreamSignal,
      });
      return { data: response.data, isLive: true, isStale: false, source: 'live', timestamp: Date.now() };
    },
    { forceRefresh, signal, emptyData: { rows: [] }, deadlineMs }
  );
}

/**
 * Parse local Egyptian market gold prices from iSagha HTML
 */
function parseIsaghaPrices(html) {
  if (typeof html !== 'string') return null;
  const result = {};
  const karats = ['24', '21', '18'];
  for (const k of karats) {
    const regex = new RegExp(`(?:عيار\\s*${k}|ذهب عيار ${k})[\\s\\S]{1,300}?(?:data-testid="price-figure"[^>]*>|class="[^"]*price[^"]*"[^>]*>)([0-9.,]+)`, 'i');
    const m = html.match(regex);
    if (m && m[1]) {
      const val = parseFloat(m[1].replace(/,/g, ''));
      if (!isNaN(val) && val > 0) {
        result[k] = val;
      }
    }
  }
  if (result['24'] || result['21'] || result['18']) {
    const base24 = result['24'] || (result['21'] ? result['21'] / (21 / 24) : result['18'] / (18 / 24));
    if (!result['24']) result['24'] = Math.round(base24 * 100) / 100;
    if (!result['21']) result['21'] = Math.round(base24 * (21 / 24) * 100) / 100;
    if (!result['18']) result['18'] = Math.round(base24 * (18 / 24) * 100) / 100;
    return result;
  }
  return null;
}

/**
 * Get Gold Prices per gram for 24, 21, and 18 Karat
 */
async function getGoldPrices({ forceRefresh = false, signal = null, deadlineMs = DEFAULT_DEADLINE_MS } = {}) {
  return runCoalescedFetch(
    'gold',
    async (upstreamSignal, getRemainingMs) => {
      // Tier 1: iSagha Egyptian Gold Market Live Prices
      try {
        const isaghaRes = await axios.get('https://market.isagha.com/prices', {
          headers: { ...HTTP_HEADERS, Referer: 'https://market.isagha.com/' },
          timeout: Math.min(2000, getRemainingMs()),
          signal: upstreamSignal,
        });
        const parsedPrices = parseIsaghaPrices(isaghaRes.data);
        if (parsedPrices && (parsedPrices['24'] > 0 || parsedPrices['21'] > 0)) {
          return { data: parsedPrices, isLive: true, isStale: false, source: 'isagha-live', timestamp: Date.now() };
        }
      } catch (_err) {
        if (upstreamSignal.aborted) return null;
      }

      // Tier 2: Global Gold Spot (XAU/USD) + Live Currency Exchange Rate
      try {
        const spotRes = await axios.get('https://api.gold-api.com/price/XAU', {
          headers: HTTP_HEADERS,
          timeout: Math.min(1800, getRemainingMs()),
          signal: upstreamSignal,
        });
        const spotUsd = spotRes.data && Number(spotRes.data.price);
        if (spotUsd && spotUsd > 0) {
          let usdRate = 53.8;
          try {
            const cibRes = await getCurrencyRates({ forceRefresh: false, deadlineMs: Math.min(1500, getRemainingMs()) });
            const rates = cibRes.data && (cibRes.data.rates || cibRes.data);
            if (Array.isArray(rates)) {
              const usdObj = rates.find((r) => (r.currencyID || r.currencyCode) === 'USD');
              if (usdObj && (usdObj.sellRate || usdObj.buyRate)) {
                usdRate = Number(usdObj.sellRate || usdObj.buyRate);
              }
            }
          } catch (_cibErr) {
            // Fall back to default usdRate
          }
          const price24 = Math.round((spotUsd / 31.1034768) * usdRate * 100) / 100;
          const price21 = Math.round(price24 * (21 / 24) * 100) / 100;
          const price18 = Math.round(price24 * (18 / 24) * 100) / 100;
          return { data: { '24': price24, '21': price21, '18': price18 }, isLive: true, isStale: false, source: 'spot-calculated-live', timestamp: Date.now() };
        }
      } catch (_err) {
        if (upstreamSignal.aborted) return null;
      }

      // Tier 3: DahabZaman / DahabMasr
      try {
        const fallResponse = await axios.get('https://dahabzaman.eg/en/GoldPrice/GetcurrentPriceList', {
          headers: { ...HTTP_HEADERS, Referer: 'https://dahabzaman.eg' },
          timeout: Math.min(1200, getRemainingMs()),
          signal: upstreamSignal,
        });
        if (fallResponse.data) {
          const d = fallResponse.data;
          const item24 = d['1'] || d['24'] || {};
          const item21 = d['2'] || d['21'] || {};
          const item18 = d['3'] || d['18'] || {};
          const pricePerGram = {
            '24': Number(item24.SellPrice || item24.price || (typeof item24 === 'number' ? item24 : 0)),
            '21': Number(item21.SellPrice || item21.price || (typeof item21 === 'number' ? item21 : 0)),
            '18': Number(item18.SellPrice || item18.price || (typeof item18 === 'number' ? item18 : 0)),
          };
          if (pricePerGram['24'] > 0 || pricePerGram['21'] > 0) {
            return { data: pricePerGram, isLive: true, isStale: false, source: 'dahabzaman-live', timestamp: Date.now() };
          }
        }
      } catch (_err) {
        if (upstreamSignal.aborted) return null;
      }

      // Tier 3b: DahabMasr (Legacy)
      try {
        const response = await axios.get('https://dahabmasr.com/api/price/fetch', {
          headers: { ...HTTP_HEADERS, Referer: 'https://dahabmasr.com/' },
          timeout: Math.min(1200, getRemainingMs()),
          signal: upstreamSignal,
        });
        if (Array.isArray(response.data) && response.data.length > 0) {
          const data = response.data[0];
          const pricePerGram = {
            '24': Number(data.LocalSellPrice24 || data.Sell24 || 0),
            '21': Number(data.Sell || data.Sell21 || 0),
            '18': Number(data.LocalSellPrice18 || data.Sell18 || 0),
          };
          if (pricePerGram['24'] > 0 || pricePerGram['21'] > 0) {
            return { data: pricePerGram, isLive: true, isStale: false, source: 'dahabmasr-live', timestamp: Date.now() };
          }
        }
      } catch (_err) {
        // Fall through to durable fallback
      }

      return null;
    },
    { forceRefresh, signal, emptyData: { '24': 0, '21': 0, '18': 0 }, deadlineMs }
  );
}

/**
 * Get Currency Exchange Rates from CIB Bank
 */
async function getCurrencyRates({ forceRefresh = false, signal = null, deadlineMs = DEFAULT_DEADLINE_MS } = {}) {
  return runCoalescedFetch(
    'currency',
    async (upstreamSignal, getRemainingMs) => {
      const response = await axios.get('https://www.cibeg.com/api/currency/rates', {
        headers: { ...HTTP_HEADERS, Referer: 'https://www.cibeg.com/' },
        timeout: Math.min(3000, getRemainingMs()),
        signal: upstreamSignal,
      });
      const rates = response.data && response.data.rates ? response.data.rates : response.data;
      return { data: rates, isLive: true, isStale: false, source: 'live', timestamp: Date.now() };
    },
    { forceRefresh, signal, emptyData: [], deadlineMs }
  );
}

/**
 * Clear in-memory cache & in-flight map
 */
function clearMemoryCache(key = null) {
  if (key) {
    memoryCache.delete(key);
    inFlightRequests.delete(key);
  } else {
    memoryCache.clear();
    inFlightRequests.clear();
  }
}

module.exports = {
  getStockPrices,
  getFundPrice,
  getGoldPrices,
  getCurrencyRates,
  saveToCache,
  getFromMemory,
  getDurableFallback,
  clearMemoryCache,
};
