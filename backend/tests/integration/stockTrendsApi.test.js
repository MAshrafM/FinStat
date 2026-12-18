// backend/tests/integration/stockTrendsApi.test.js
const request = require('supertest');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');
const { generateAccessToken } = require('../../utils/tokenUtils');
const app = require('../../server');
const User = require('../../models/User');
const Trade = require('../../models/Trade');
const StockHistoryCache = require('../../models/StockHistoryCache');
const StockWatchlist = require('../../models/StockWatchlist');
const { fetchAndCacheStockHistory, syncStaleStockHistories } = require('../../services/stockHistoryService');
const { normalizeEgxTicker } = require('../../utils/tickerNormalizer');
const { COLLECTIONS_TO_EXPORT, buildEjsonBackup } = require('../../utils/backupExporter');
const { importBackupBuffer } = require('../../utils/backupImporter');
const portfolioService = require('../../utils/portfolioService');

jest.setTimeout(120000);

function makeYahooMockPayload(count = 210, startPrice = 50) {
  const startTs = Math.floor(Date.parse('2026-01-01T00:00:00Z') / 1000);
  const timestamps = [];
  const rawCloses = [];
  const adjCloses = [];
  for (let i = 0; i < count; i += 1) {
    timestamps.push(startTs + i * 86400);
    const val = Number((startPrice + i * 0.25).toFixed(2));
    rawCloses.push(val);
    adjCloses.push(val);
  }
  return {
    chart: {
      result: [
        {
          timestamp: timestamps,
          indicators: {
            quote: [{ close: rawCloses }],
            adjclose: [{ adjclose: adjCloses }],
          },
        },
      ],
    },
  };
}

describe('Phase 5b (W5b U4): /api/stocks/* Real-RS Integration Suite (T9 & T10-API)', () => {
  let owner;
  let viewer;
  let otherUser;
  let ownerToken;
  let viewerToken;
  let otherToken;

  beforeAll(async () => {
    await connect();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    portfolioService.invalidatePortfolioCache();

    owner = await User.create({ username: 'w5b_owner', password: 'Password123!', role: 'manager' });
    viewer = await User.create({
      username: 'w5b_viewer',
      password: 'Password123!',
      role: 'viewer',
      managedBy: owner._id,
    });
    otherUser = await User.create({ username: 'w5b_other', password: 'Password123!', role: 'manager' });

    ownerToken = generateAccessToken(owner);
    viewerToken = generateAccessToken(viewer);
    otherToken = generateAccessToken(otherUser);
  });

  test('T9: Ticker normalization, SSRF rejection (400), dual close+adjclose cache, 429 stale fallback, and <=20 cron cap', async () => {
    expect(normalizeEgxTicker(' comi.ca ')).toEqual({
      stockCode: 'COMI',
      providerSymbols: { yahoo: 'COMI.CA' },
    });
    expect(() => normalizeEgxTicker('../../admin')).toThrow();

    // HTTP SSRF rejection
    const ssrfRes = await request(app)
      .post('/api/stocks/watchlist')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ ticker: '../etc/passwd' });
    expect(ssrfRes.status).toBe(400);

    // Sync COMI from mocked Yahoo v8 (210 bars -> status 'fresh')
    const mockFetcher = async () => ({
      ok: true,
      status: 200,
      json: async () => makeYahooMockPayload(210, 50),
    });
    const freshDoc = await fetchAndCacheStockHistory('comi.ca', { fetcher: mockFetcher, force: true });
    expect(freshDoc.stockCode).toBe('COMI');
    expect(freshDoc.providerSymbols.yahoo).toBe('COMI.CA');
    expect(freshDoc.status).toBe('fresh');
    expect(freshDoc.bars).toHaveLength(210);
    expect(freshDoc.bars[0].close).toBe(50);
    expect(freshDoc.bars[0].adjclose).toBe(50);

    // Simulate Yahoo 429 outage -> preserves bars with status 'stale'
    const failFetcher = async () => ({ ok: false, status: 429 });
    const staleDoc = await fetchAndCacheStockHistory('COMI', { fetcher: failFetcher, force: true });
    expect(staleDoc.status).toBe('stale');
    expect(staleDoc.bars).toHaveLength(210);

    // Bounded cron sync <= 20 tickers even when 25 stale tickers exist
    const bulkWatch = [];
    for (let i = 1; i <= 25; i += 1) {
      bulkWatch.push({
        user: owner._id,
        stockCode: `EGX${i}`,
        providerSymbols: { yahoo: `EGX${i}.CA` },
      });
    }
    await StockWatchlist.insertMany(bulkWatch);

    const cronRes = await syncStaleStockHistories({ maxTickers: 20, fetcher: mockFetcher, delayMs: 0 });
    expect(cronRes.syncedCount).toBe(20);
  });

  test('T10-API: Trends & History endpoints, 50-ticker Watchlist cap, Viewer 403, Tenant 404, and EJSON backup scoping', async () => {
    // Verify backup allowlist includes stockwatchlists and excludes global stockhistorycaches
    expect(COLLECTIONS_TO_EXPORT).toContain('stockwatchlists');
    expect(COLLECTIONS_TO_EXPORT).not.toContain('stockhistorycaches');

    // Seed 210 bars for COMI + completed winning trade iteration
    const mockFetcher = async () => ({
      ok: true,
      status: 200,
      json: async () => makeYahooMockPayload(210, 50),
    });
    await fetchAndCacheStockHistory('COMI', { fetcher: mockFetcher, force: true });

    await Trade.create([
      {
        user: owner._id,
        date: new Date('2026-01-10T00:00:00Z'),
        broker: 'Thndr',
        stockCode: 'COMI',
        iteration: 1,
        type: 'Buy',
        shares: 100,
        price: 52,
        priceInPiastres: 5200,
        totalValue: 5200,
        totalValueInPiastres: 520000,
      },
      {
        user: owner._id,
        date: new Date('2026-02-10T00:00:00Z'),
        broker: 'Thndr',
        stockCode: 'COMI',
        iteration: 1,
        type: 'Sell',
        shares: 100,
        price: 60,
        priceInPiastres: 6000,
        totalValue: 6000,
        totalValueInPiastres: 600000,
      },
    ]);

    // Add COMI to watchlist
    const addRes = await request(app)
      .post('/api/stocks/watchlist')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ ticker: 'comi.ca', notes: 'Core bank' });
    expect(addRes.status).toBe(201);
    expect(addRes.body.data.stockCode).toBe('COMI');

    // Viewer blocked from POST/DELETE watchlist (403) but allowed on GET /trends & GET /:ticker/history (200)
    const viewerAdd = await request(app)
      .post('/api/stocks/watchlist')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ ticker: 'TMGH' });
    expect(viewerAdd.status).toBe(403);

    const viewerTrends = await request(app)
      .get('/api/stocks/trends')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(viewerTrends.status).toBe(200);
    expect(viewerTrends.body.items).toHaveLength(1);
    expect(viewerTrends.body.items[0].stockCode).toBe('COMI');
    expect(viewerTrends.body.items[0].winRate.wins).toBe(1);
    expect(viewerTrends.body.items[0].disclaimer).toMatch(/not regulated investment advice/i);

    const histRes = await request(app)
      .get('/api/stocks/COMI/history')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(histRes.status).toBe(200);
    expect(histRes.body.bars).toHaveLength(210);
    expect(histRes.body.markers).toHaveLength(2);
    expect(histRes.body.indicators.sma200).not.toBeNull();

    // Tenant isolation: otherUser deleting owner's watchlist ticker gets 404
    const otherDel = await request(app)
      .delete('/api/stocks/watchlist/COMI')
      .set('Authorization', `Bearer ${otherToken}`);
    expect(otherDel.status).toBe(404);

    // EJSON backup round-trip preserves StockWatchlist and excludes StockHistoryCache
    const buffer = await buildEjsonBackup();
    await clearDatabase();
    await importBackupBuffer(buffer, { allowUsers: true });

    const restoredWatch = await StockWatchlist.find({ user: owner._id }).lean();
    expect(restoredWatch).toHaveLength(1);
    expect(restoredWatch[0].stockCode).toBe('COMI');
    const restoredCacheCount = await StockHistoryCache.countDocuments({});
    expect(restoredCacheCount).toBe(0);

    // 50-ticker watchlist cap -> 51st ticker returns 400
    const extra49 = [];
    for (let i = 1; i <= 49; i += 1) {
      extra49.push({
        user: owner._id,
        stockCode: `CAP${i}`,
        providerSymbols: { yahoo: `CAP${i}.CA` },
      });
    }
    await StockWatchlist.insertMany(extra49);

    const cap51Res = await request(app)
      .post('/api/stocks/watchlist')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ ticker: 'OVER51' });
    expect(cap51Res.status).toBe(400);
  });
});
