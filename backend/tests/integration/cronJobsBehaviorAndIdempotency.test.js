// backend/tests/integration/cronJobsBehaviorAndIdempotency.test.js
const { connect, closeDatabase, clearDatabase } = require('../helpers/testDbReplSet');
const User = require('../../models/User');
const Currency = require('../../models/Currency');
const ForexRateHistory = require('../../models/ForexRateHistory');
const Expenditure = require('../../models/Expenditure');
const RecurringSuggestion = require('../../models/RecurringSuggestion');
const Certificate = require('../../models/Certificate');
const marketPriceService = require('../../utils/marketPriceService');
const { runDailyForexRevaluation } = require('../../jobs/forexRevaluationJob');
const { runDailyRecurringScan } = require('../../jobs/recurringJob');
const { runDailyCertificatePayouts } = require('../../jobs/certificatePayoutJob');
const { runDailyMaintenance } = require('../../jobs/dailyMaintenanceJob');

describe('Phase A2-6b [AUD2-QA-003]: Cron Jobs Behavioral & Double-Run Idempotency Tests', () => {
  jest.setTimeout(60000);

  let user;

  beforeAll(async () => {
    await connect();
    await Promise.all([
      User.createIndexes(),
      Currency.createIndexes(),
      ForexRateHistory.createIndexes(),
      Expenditure.createIndexes(),
      RecurringSuggestion.createIndexes(),
      Certificate.createIndexes(),
    ]);
  });

  beforeEach(async () => {
    await clearDatabase();
    user = await User.create({
      username: 'cron_test_user',
      email: 'cron@finstat.test',
      password: 'hashed_password_123',
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  test('T1a: runDailyForexRevaluation updates active holdings and stores exactly 1 UTC snapshot across double runs', async () => {
    jest.spyOn(marketPriceService, 'getCurrencyRates').mockResolvedValue({
      data: [{ currencyID: 'USD', buyRate: 49.5, sellRate: 50 }],
      source: 'CIB',
      isStale: false,
    });

    const holding = await Currency.create({
      user: user._id,
      name: 'US Dollar',
      currencyCode: 'USD',
      amount: 200,
      price: 9000,
      purchaseRate: 45,
      date: new Date('2026-01-01T00:00:00.000Z'),
    });

    const run1 = await runDailyForexRevaluation();
    expect(run1.success).toBe(true);
    expect(run1.usersProcessed).toBe(1);
    expect(run1.holdingsUpdated).toBe(1);

    const updated = await Currency.findById(holding._id);
    expect(updated.currentRate).toBe(50);

    const snapshotsAfterRun1 = await ForexRateHistory.countDocuments({ baseCurrency: 'EGP' });
    expect(snapshotsAfterRun1).toBe(1);

    // Run a second time on same UTC day -> idempotent snapshot count (still 1)
    const run2 = await runDailyForexRevaluation();
    expect(run2.success).toBe(true);
    const snapshotsAfterRun2 = await ForexRateHistory.countDocuments({ baseCurrency: 'EGP' });
    expect(snapshotsAfterRun2).toBe(1);
  });

  test('T1b: runDailyRecurringScan detects recurring pattern on run 1 and creates 0 duplicates on run 2', async () => {
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;

    // Seed 3 monthly Netflix bills within the last 90 days
    await Expenditure.create([
      {
        user: user._id,
        date: new Date(now - 65 * dayMs),
        description: 'Netflix Subscription',
        category: 'Entertainment',
        account: 'Bank',
        transactionType: 'W',
        transactionValue: 250,
        transactionValueInPiastres: 25000,
      },
      {
        user: user._id,
        date: new Date(now - 35 * dayMs),
        description: 'Netflix Subscription',
        category: 'Entertainment',
        account: 'Bank',
        transactionType: 'W',
        transactionValue: 250,
        transactionValueInPiastres: 25000,
      },
      {
        user: user._id,
        date: new Date(now - 5 * dayMs),
        description: 'Netflix Subscription',
        category: 'Entertainment',
        account: 'Bank',
        transactionType: 'W',
        transactionValue: 250,
        transactionValueInPiastres: 25000,
      },
    ]);

    const count1 = await runDailyRecurringScan();
    expect(count1).toBeGreaterThanOrEqual(1);
    const suggestionsAfterRun1 = await RecurringSuggestion.countDocuments({ user: user._id });
    expect(suggestionsAfterRun1).toBe(1);

    // Second run must be idempotent (still 1 suggestion)
    await runDailyRecurringScan();
    const suggestionsAfterRun2 = await RecurringSuggestion.countDocuments({ user: user._id });
    expect(suggestionsAfterRun2).toBe(1);
  });

  test('T1c: runDailyCertificatePayouts & runDailyMaintenance disburse due payout once, flip matured cert, and are idempotent on re-run', async () => {
    const asOfDate = new Date('2026-06-15T12:00:00.000Z');

    // 1 due active certificate (monthly, started 2026-05-15 -> due 2026-06-15)
    const dueCert = await Certificate.create({
      user: user._id,
      name: 'Due Monthly CD',
      amount: 120000,
      interest: 12,
      period: 12,
      payoutInterval: 'monthly',
      startDate: new Date('2026-05-15T00:00:00.000Z'),
      maturityDate: new Date('2027-05-15T00:00:00.000Z'),
      status: 'active',
      autoReinvest: false,
    });

    // 1 past-maturity certificate (matured 2026-05-01, lastPayoutDate 2026-05-01 -> nextDue 2026-06-01 > maturityDate)
    const maturedCert = await Certificate.create({
      user: user._id,
      name: 'Matured CD',
      amount: 50000,
      interest: 18,
      period: 12,
      payoutInterval: 'monthly',
      startDate: new Date('2025-05-01T00:00:00.000Z'),
      maturityDate: new Date('2026-05-01T00:00:00.000Z'),
      lastPayoutDate: new Date('2026-05-01T00:00:00.000Z'),
      status: 'active',
      autoReinvest: false,
    });

    // Run 1 via combined runDailyMaintenance
    const maint1 = await runDailyMaintenance(asOfDate);
    expect(maint1.success).toBe(true);
    expect(maint1.certificatePayouts.processedCount).toBe(1);

    const expAfterRun1 = await Expenditure.find({
      user: user._id,
      linkedCertificateId: dueCert._id,
      deletedAt: null,
    });
    expect(expAfterRun1).toHaveLength(1);
    expect(expAfterRun1[0].transactionValue).toBe(1200);

    const refreshedMatured = await Certificate.findById(maturedCert._id);
    expect(refreshedMatured.status).toBe('matured');

    // Run 2 on same date -> 0 new payouts, still exactly 1 expenditure
    const payoutRun2 = await runDailyCertificatePayouts(asOfDate);
    expect(payoutRun2.processedCount).toBe(0);

    const expAfterRun2 = await Expenditure.countDocuments({
      user: user._id,
      linkedCertificateId: dueCert._id,
      deletedAt: null,
    });
    expect(expAfterRun2).toBe(1);
  });
});
