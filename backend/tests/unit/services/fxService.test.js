// backend/tests/unit/services/fxService.test.js
jest.mock('../../../utils/portfolioService', () => ({
  getPortfolioSummary: jest.fn(),
}));
jest.mock('../../../utils/marketPriceService', () => ({
  getGoldPrices: jest.fn(),
}));
jest.mock('../../../utils/forexRevaluation', () => ({
  fetchLatestRates: jest.fn(),
  normalizeCurrencyCode: jest.fn((raw) => {
    const map = { 'US Dollar': 'USD', Dollar: 'USD', Euro: 'EUR' };
    const trimmed = String(raw || '').trim();
    return map[trimmed] || trimmed.toUpperCase();
  }),
}));
jest.mock('../../../services/netWorthService', () => ({
  computeCanonicalNetWorth: jest.fn(),
  isCanonicalNetWorthEnabled: jest.fn(),
  recordShadowComparison: jest.fn(),
}));
jest.mock('../../../models/Currency', () => ({
  find: jest.fn(),
}));
jest.mock('../../../models/ForexRateHistory', () => ({
  find: jest.fn(),
}));
jest.mock('../../../services/benchmarkService', () => ({
  getGold24kBenchmarkBarsSafe: jest.fn().mockResolvedValue([]),
}));

const portfolioService = require('../../../utils/portfolioService');
const marketPriceService = require('../../../utils/marketPriceService');
const forexRevaluation = require('../../../utils/forexRevaluation');
const netWorthService = require('../../../services/netWorthService');
const Currency = require('../../../models/Currency');
const ForexRateHistory = require('../../../models/ForexRateHistory');
const benchmarkService = require('../../../services/benchmarkService');
const { calculatePurchasingPower } = require('../../../services/fxService');

const mockHistoryFind = (docs) => {
  ForexRateHistory.find.mockReturnValue({
    sort: jest.fn().mockReturnValue({
      limit: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(docs),
      }),
    }),
  });
};

const mockCurrencyFind = (docs) => {
  Currency.find.mockReturnValue({
    sort: jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue(docs),
    }),
  });
};

describe('Phase A2-6b [AUD2-QA-004]: fxService Unit Tests', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    benchmarkService.getGold24kBenchmarkBarsSafe.mockResolvedValue([]);
  });

  test('computes canonical purchasing power in 24K gold & USD and normalizes "US Dollar" holdings to USD', async () => {
    netWorthService.computeCanonicalNetWorth.mockResolvedValue({
      totalLiquidAssets: 100000,
      investedMarketValue: 400000,
      brokerCash: 0,
      netWorth: 500000,
    });
    netWorthService.isCanonicalNetWorthEnabled.mockReturnValue(true);
    portfolioService.getPortfolioSummary.mockResolvedValue({
      totalCurrentValue: 500000,
      netBrokerCash: 0,
    });
    marketPriceService.getGoldPrices.mockResolvedValue({
      data: { '24': 5000 },
      isStale: false,
      source: 'live-gold',
    });
    forexRevaluation.fetchLatestRates.mockResolvedValue({
      rates: { USD: 50, EUR: 55 },
      isStale: false,
      rateSource: 'CIB',
    });
    mockHistoryFind([
      { date: new Date('2026-06-02T00:00:00.000Z'), rates: { USD: 50 } },
      { date: new Date('2026-06-01T00:00:00.000Z'), rates: { USD: 48 } },
    ]);
    mockCurrencyFind([
      {
        _id: 'c1',
        name: 'US Dollar',
        amount: 1000,
        purchaseRate: 45,
        priceInPiastres: 4500000,
        date: new Date('2026-01-01T00:00:00.000Z'),
      },
    ]);

    const res = await calculatePurchasingPower('user-1');

    expect(res.current.netWorthEgp).toBe(500000);
    expect(res.current.purchasingPowerGoldGrams).toBe(100);
    expect(res.current.purchasingPowerUsd).toBe(10000);
    expect(res.current.goldPriceStatus).toBe('live');
    expect(res.current.usdRateStatus).toBe('live');
    expect(netWorthService.recordShadowComparison).not.toHaveBeenCalled();

    // Chronological order (oldest first)
    expect(res.timeline).toHaveLength(2);
    expect(res.timeline[0].usdRate).toBe(48);
    expect(res.timeline[1].usdRate).toBe(50);

    // Normalized holding code + unrealized gain
    expect(res.currencyHoldings).toHaveLength(1);
    expect(res.currencyHoldings[0]).toEqual(
      expect.objectContaining({
        currencyCode: 'USD',
        currentRate: 50,
        costBasisEgp: 45000,
        currentValueEgp: 50000,
        currentValueUsd: 1000,
        unrealizedGainLossEgp: 5000,
      })
    );
  });

  test('records shadow comparison in legacy mode and safely handles upstream scraper failures & zero rates', async () => {
    netWorthService.computeCanonicalNetWorth.mockResolvedValue({
      totalLiquidAssets: 50000,
      investedMarketValue: 50000,
      brokerCash: 0,
      netWorth: 100000,
    });
    netWorthService.isCanonicalNetWorthEnabled.mockReturnValue(false);
    netWorthService.recordShadowComparison.mockResolvedValue(undefined);
    portfolioService.getPortfolioSummary.mockResolvedValue({
      totalCurrentValue: 95000,
      netBrokerCash: 5000,
    });
    marketPriceService.getGoldPrices.mockRejectedValue(new Error('Scraper down'));
    forexRevaluation.fetchLatestRates.mockRejectedValue(new Error('CIB down'));
    mockHistoryFind([]);
    mockCurrencyFind([]);

    const res = await calculatePurchasingPower('user-2');

    expect(netWorthService.recordShadowComparison).toHaveBeenCalledWith({
      surface: 'purchasing_power',
      legacyNetWorth: 100000,
      canonicalNetWorth: 100000,
    });
    expect(res.current.purchasingPowerGoldGrams).toBe(0);
    expect(res.current.purchasingPowerUsd).toBe(0);
    expect(res.current.goldPriceStatus).toBe('stale');
    expect(res.current.usdRateStatus).toBe('stale');
  });

  test('handles Map snapshots, missing priceInPiastres, zero usdRate on USD holdings, and netWorth/portfolio fallbacks', async () => {
    netWorthService.computeCanonicalNetWorth.mockRejectedValue(new Error('DB glitch'));
    netWorthService.isCanonicalNetWorthEnabled.mockReturnValue(true);
    portfolioService.getPortfolioSummary.mockRejectedValue(new Error('Cache miss'));
    marketPriceService.getGoldPrices.mockResolvedValue({ data: {}, isStale: true });
    forexRevaluation.fetchLatestRates.mockResolvedValue({ rates: {}, isStale: true });

    const mapSnap = new Map([['USD', 49]]);
    mockHistoryFind([{ date: new Date('2026-06-01T00:00:00.000Z'), rates: mapSnap }]);
    mockCurrencyFind([
      {
        _id: 'c2',
        name: 'US Dollar',
        amount: 100,
        price: 4800,
        date: new Date('2026-02-01T00:00:00.000Z'),
      },
      {
        _id: 'c3',
        currencyCode: 'EUR',
        amount: 0,
        date: new Date('2026-02-01T00:00:00.000Z'),
      },
    ]);

    const res = await calculatePurchasingPower('user-3', { forceRefresh: true, limit: 10 });

    expect(res.current.netWorthEgp).toBe(0);
    expect(res.current.goldPriceStatus).toBe('stale');
    expect(res.current.usdRateStatus).toBe('stale');
    expect(res.timeline).toHaveLength(1);
    expect(res.timeline[0].usdRate).toBe(49);
    expect(res.currencyHoldings).toHaveLength(2);
    expect(res.currencyHoldings[0].currentValueUsd).toBe(100);
    expect(res.currencyHoldings[1].unrealizedGainLossPercentage).toBe(0);
  });

  test('prefers COMEX-derived BenchmarkHistory GOLD_24K_EGP bars (exact & nearest-prior) over synthetic USD ratio', async () => {
    netWorthService.computeCanonicalNetWorth.mockResolvedValue({
      totalLiquidAssets: 100000,
      investedMarketValue: 300000,
      brokerCash: 0,
      netWorth: 400000,
    });
    netWorthService.isCanonicalNetWorthEnabled.mockReturnValue(true);
    marketPriceService.getGoldPrices.mockResolvedValue({
      data: { '24': 5000 },
      isStale: false,
      source: 'live-gold',
    });
    forexRevaluation.fetchLatestRates.mockResolvedValue({
      rates: { USD: 50 },
      isStale: false,
      rateSource: 'CIB',
    });
    benchmarkService.getGold24kBenchmarkBarsSafe.mockResolvedValue([
      { date: '2026-06-01', close: 4200.5 },
      { date: '2026-06-03', close: 4300.25 },
    ]);
    mockHistoryFind([
      { date: new Date('2026-06-03T00:00:00.000Z'), rates: { USD: 50 } },
      { date: new Date('2026-06-02T00:00:00.000Z'), rates: { USD: 49.5 } },
    ]);
    mockCurrencyFind([]);

    const res = await calculatePurchasingPower('user-4');

    expect(res.timeline).toHaveLength(2);
    // 2026-06-02 carries forward nearest prior bar (2026-06-01 -> 4200.5)
    expect(res.timeline[0].goldPrice24k).toBe(4200.5);
    // 2026-06-03 uses exact bar match (4300.25)
    expect(res.timeline[1].goldPrice24k).toBe(4300.25);
  });
});
