// backend/tests/unit/utils/exchangeRateResolver.test.js
jest.mock('../../../models/ForexRateHistory', () => ({
  findOne: jest.fn(),
}));
jest.mock('../../../utils/forexRevaluation', () => ({
  fetchLatestRates: jest.fn(),
}));

const ForexRateHistory = require('../../../models/ForexRateHistory');
const { fetchLatestRates } = require('../../../utils/forexRevaluation');
const { resolveExchangeRate } = require('../../../utils/exchangeRateResolver');

const mockFindOneResult = (doc) => {
  ForexRateHistory.findOne.mockReturnValue({
    sort: jest.fn().mockResolvedValue(doc),
  });
};

describe('Phase A2-6b [AUD2-QA-004]: exchangeRateResolver Unit Tests', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('returns base rate 1 for EGP or omitted currency', async () => {
    await expect(resolveExchangeRate('egp', new Date(), null, 'user')).resolves.toEqual({
      rate: 1,
      source: 'base',
    });
    await expect(resolveExchangeRate('', new Date(), null, 'user')).resolves.toEqual({
      rate: 1,
      source: 'base',
    });
    expect(ForexRateHistory.findOne).not.toHaveBeenCalled();
  });

  test('respects admin override rate when userRole is admin and clientRate > 0', async () => {
    const res = await resolveExchangeRate('USD', '2026-05-01', 51.25, 'admin');
    expect(res).toEqual({ rate: 51.25, source: 'admin_override' });
    expect(ForexRateHistory.findOne).not.toHaveBeenCalled();
  });

  test('ignores clientRate for non-admin user and uses historical snapshot within 7 days (plain object & Map)', async () => {
    const snapDate = new Date('2026-05-08T00:00:00.000Z');
    mockFindOneResult({ date: snapDate, rates: { USD: 49.5 } });

    const resPlain = await resolveExchangeRate('usd', '2026-05-10T12:00:00.000Z', 99, 'user');
    expect(resPlain).toEqual({
      rate: 49.5,
      source: 'historical_snapshot',
      snapshotDate: snapDate,
    });

    const mapRates = new Map([['EUR', 54.2]]);
    mockFindOneResult({ date: snapDate, rates: mapRates });
    const resMap = await resolveExchangeRate('EUR', '2026-05-12T00:00:00.000Z', null, 'user');
    expect(resMap).toEqual({
      rate: 54.2,
      source: 'historical_snapshot',
      snapshotDate: snapDate,
    });
  });

  test('falls back to live rate when historical snapshot is older than 7 days and transaction is recent (<= 1 day)', async () => {
    const staleDate = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000);
    mockFindOneResult({ date: staleDate, rates: { USD: 45 } });
    fetchLatestRates.mockResolvedValue({ rates: { USD: 50.1 } });

    const res = await resolveExchangeRate('USD', new Date(), null, 'user');
    expect(res).toEqual({ rate: 50.1, source: 'live_market' });
  });

  test('throws BadRequestError when no recent snapshot exists and transaction is older than 1 day or live fetch fails', async () => {
    mockFindOneResult(null);
    await expect(
      resolveExchangeRate('GBP', '2025-01-01T00:00:00.000Z', null, 'user')
    ).rejects.toThrow(/No exchange rate snapshot available for GBP/);

    // Live fetch fails on today's date
    fetchLatestRates.mockRejectedValueOnce(new Error('Upstream timeout'));
    await expect(resolveExchangeRate('GBP', new Date(), null, 'user')).rejects.toThrow(
      /No exchange rate snapshot available for GBP/
    );
  });
});
