// backend/tests/unit/marketPriceCoalescing.test.js
const axios = require('axios');
const MarketPriceCache = require('../../models/MarketPriceCache');
const marketPriceService = require('../../utils/marketPriceService');

describe('Phase A3-1a (U4 / R1b-3 / T1b-2): marketPriceService Coalescing, Cancellation & SWR', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    marketPriceService.clearMemoryCache();
    jest.spyOn(MarketPriceCache, 'findOne').mockResolvedValue(null);
    jest.spyOn(MarketPriceCache, 'findOneAndUpdate').mockResolvedValue(null);
  });

  test('1. coalesces 3 concurrent cold getStockPrices calls into 1 upstream HTTP request', async () => {
    let resolveHttp;
    const getSpy = jest.spyOn(axios, 'get').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveHttp = resolve;
        })
    );

    const p1 = marketPriceService.getStockPrices();
    const p2 = marketPriceService.getStockPrices();
    const p3 = marketPriceService.getStockPrices();

    // Flush microtasks for MongoDB cold-start check
    await new Promise((r) => setImmediate(r));
    expect(getSpy).toHaveBeenCalledTimes(1);

    resolveHttp({ data: [{ code: 'COMI', price: 85 }] });
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(r1.priceStatus).toBe('fresh');
    expect(r1.data).toEqual([{ code: 'COMI', price: 85 }]);
    expect(r2.data).toEqual(r1.data);
    expect(r3.data).toEqual(r1.data);
  });

  test('2. aborts stalled upstream at deadlineMs and returns durable stale fallback', async () => {
    let capturedSignal = null;
    jest.spyOn(axios, 'get').mockImplementation((_url, config) => {
      capturedSignal = config.signal;
      return new Promise((_resolve, reject) => {
        config.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    });

    // Seed expired stale MongoDB doc
    const staleDate = new Date(Date.now() - 60 * 60 * 1000);
    MarketPriceCache.findOne.mockResolvedValue({
      key: 'stocks',
      data: [{ code: 'COMI', price: 79 }],
      updatedAt: staleDate,
    });

    const start = Date.now();
    const res = await marketPriceService.getStockPrices({ deadlineMs: 120 });
    const elapsed = Date.now() - start;

    expect(capturedSignal.aborted).toBe(true);
    expect(elapsed).toBeLessThan(1000);
    expect(res.priceStatus).toBe('stale');
    expect(res.isStale).toBe(true);
    expect(res.data).toEqual([{ code: 'COMI', price: 79 }]);
  });

  test('3. decouples subscriber aborts and aborts upstream only when 0 subscribers remain', async () => {
    let capturedSignal = null;
    let resolveHttp;
    jest.spyOn(axios, 'get').mockImplementation((_url, config) => {
      capturedSignal = config.signal;
      return new Promise((resolve, reject) => {
        resolveHttp = resolve;
        config.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    });

    const c1 = new AbortController();
    const c2 = new AbortController();
    const p1 = marketPriceService.getStockPrices({ signal: c1.signal, deadlineMs: 5000 });
    const p2 = marketPriceService.getStockPrices({ signal: c2.signal, deadlineMs: 5000 });

    await new Promise((r) => setImmediate(r));
    expect(capturedSignal.aborted).toBe(false);

    // Abort subscriber 1 -> upstream stays alive for subscriber 2
    c1.abort();
    await expect(p1).rejects.toThrow(/Aborted/);
    expect(capturedSignal.aborted).toBe(false);

    // Resolve upstream -> subscriber 2 succeeds
    resolveHttp({ data: [{ code: 'TMGH', price: 55 }] });
    const r2 = await p2;
    expect(r2.data).toEqual([{ code: 'TMGH', price: 55 }]);

    // Now test zero-subscriber abort on a fresh call
    marketPriceService.clearMemoryCache();
    let capturedSignal2 = null;
    jest.spyOn(axios, 'get').mockImplementation((_url, config) => {
      capturedSignal2 = config.signal;
      return new Promise((_resolve, reject) => {
        config.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    });

    const c3 = new AbortController();
    const p3 = marketPriceService.getStockPrices({ signal: c3.signal, deadlineMs: 5000 });
    await new Promise((r) => setImmediate(r));
    c3.abort();
    await expect(p3).rejects.toThrow(/Aborted/);
    expect(capturedSignal2.aborted).toBe(true);
  });

  test('4. timestamp overwrite guard blocks older response from overwriting newer cache entry', async () => {
    const newerTs = Date.now();
    const olderTs = newerTs - 10000;

    await marketPriceService.saveToCache('stocks', [{ code: 'COMI', price: 90 }], 'live', 60000, newerTs);
    const written = await marketPriceService.saveToCache('stocks', [{ code: 'COMI', price: 70 }], 'late', 60000, olderTs);

    expect(written).toBe(false);
    const mem = marketPriceService.getFromMemory('stocks');
    expect(mem.data).toEqual([{ code: 'COMI', price: 90 }]);
  });
});
