// backend/tests/integration/financialAnalyticsApi.test.js
const request = require('supertest');
const mongoose = require('mongoose');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');
const { generateAccessToken } = require('../../utils/tokenUtils');
const app = require('../../server');
const User = require('../../models/User');
const NetWorthSnapshot = require('../../models/NetWorthSnapshot');
const Expenditure = require('../../models/Expenditure');
const Paycheck = require('../../models/Paycheck');
const RealEstate = require('../../models/RealEstate');
const BenchmarkHistory = require('../../models/BenchmarkHistory');
const benchmarkService = require('../../services/benchmarkService');
const { COLLECTIONS_TO_EXPORT } = require('../../utils/backupExporter');
const portfolioService = require('../../utils/portfolioService');

jest.setTimeout(120000);

describe('Phase 4 (W4 U4): /api/analytics/* Real-RS Integration Suite (T7 & T8-API)', () => {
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

    owner = await User.create({
      username: 'w4_owner',
      password: 'Password123!',
      role: 'manager',
    });
    viewer = await User.create({
      username: 'w4_viewer',
      password: 'Password123!',
      role: 'viewer',
      managedBy: owner._id,
    });
    otherUser = await User.create({
      username: 'w4_other',
      password: 'Password123!',
      role: 'manager',
    });

    ownerToken = generateAccessToken(owner);
    viewerToken = generateAccessToken(viewer);
    otherToken = generateAccessToken(otherUser);
  });

  test('T7-1: Net Worth Breakdown classifies coarse_3, missing, and granular_8 with exact 8-bucket sum & 8->3 down-aggregation', async () => {
    // 1. Pre-deploy coarse_3 snapshot
    await NetWorthSnapshot.create({
      user: owner._id,
      snapshotDate: '2026-11-01',
      netWorth: 150000,
      netWorthInPiastres: 15000000,
      liquidAssets: 50000,
      liquidAssetsInPiastres: 5000000,
      investedAssets: 100000,
      investedAssetsInPiastres: 10000000,
      lendingReceivables: 10000,
      lendingReceivablesInPiastres: 1000000,
      liabilities: 10000,
      liabilitiesInPiastres: 1000000,
    });

    // 2. Missing-allocation snapshot (raw driver insert bypassing Mongoose defaults)
    await mongoose.connection.db.collection('networthsnapshots').insertOne({
      user: owner._id,
      snapshotDate: '2026-11-05',
      netWorth: 160000,
      netWorthInPiastres: 16000000,
      liabilities: 0,
      liabilitiesInPiastres: 0,
    });

    // 3. Seed owned investment property + bank expenditure so on-demand capture creates today's granular_8 snapshot
    await RealEstate.create({
      user: owner._id,
      name: 'Investment Apt',
      type: 'Residential',
      isPrimaryResidence: false,
      purchasePrice: 200000,
      purchasePriceInPiastres: 20000000,
      currentValuation: 250000,
      currentValuationInPiastres: 25000000,
      purchaseDate: new Date('2025-01-01T00:00:00Z'),
      status: 'Owned',
    });

    const res = await request(app)
      .get('/api/analytics/net-worth-breakdown?range=all')
      .set('Authorization', `Bearer ${ownerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.snapshots.length).toBeGreaterThanOrEqual(3);

    const coarseSnap = res.body.snapshots.find((s) => s.snapshotDate === '2026-11-01');
    const missingSnap = res.body.snapshots.find((s) => s.snapshotDate === '2026-11-05');
    const granularSnap = res.body.snapshots[res.body.snapshots.length - 1];

    expect(coarseSnap.allocationMode).toBe('coarse_3');
    expect(coarseSnap.allocationInPiastres).toBeNull();
    expect(coarseSnap.coarseInPiastres).toEqual({
      liquidAssetsInPiastres: 5000000,
      investedAssetsInPiastres: 10000000,
      lendingReceivablesInPiastres: 1000000,
    });

    expect(missingSnap.allocationMode).toBe('missing');
    expect(missingSnap.allocationInPiastres).toBeNull();
    expect(missingSnap.coarseInPiastres).toBeNull();

    expect(granularSnap.allocationMode).toBe('granular_8');
    expect(res.body.granularStartDate).toBe(granularSnap.snapshotDate);

    // Exact 8-bucket sum invariant & totalAssets - liabilities === netWorth
    const alloc = granularSnap.allocationInPiastres;
    const sum8 =
      alloc.equities +
      alloc.mutualFunds +
      alloc.certificates +
      alloc.gold +
      alloc.realEstate +
      alloc.forex +
      alloc.liquidCash +
      alloc.receivables;
    expect(sum8).toBe(granularSnap.totalAssetsInPiastres);
    expect(granularSnap.totalAssetsInPiastres - granularSnap.liabilitiesInPiastres).toBe(
      granularSnap.netWorthInPiastres
    );
    expect(granularSnap.coarseInPiastres.investedAssetsInPiastres).toBe(
      alloc.equities +
        alloc.mutualFunds +
        alloc.certificates +
        alloc.gold +
        alloc.realEstate +
        alloc.forex
    );
  });

  test('T7-2: Server-side MoM & YoY Comparisons aggregate >1,000 Expenditure rows with zero client truncation', async () => {
    const now = new Date();
    const currMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 2));
    const priorMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 10));
    const priorYearDate = new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth() - 2, 15));

    // Seed 1,050 rows: 600 in current month (100 EGP each = 60,000 EGP), 450 in prior month (100 EGP each = 45,000 EGP)
    // Plus 10 rows in prior year (200 EGP each = 2,000 EGP)
    const docs = [];
    for (let i = 0; i < 600; i += 1) {
      docs.push({
        user: owner._id,
        date: currMonthDate,
        description: `Groceries ${i}`,
        categories: ['Groceries'],
        transactionValue: 100,
        transactionValueInPiastres: 10000,
        transactionType: 'W',
        autoGenerated: false,
        deletedAt: null,
      });
    }
    for (let i = 0; i < 450; i += 1) {
      docs.push({
        user: owner._id,
        date: priorMonthDate,
        description: `Prior Groceries ${i}`,
        categories: ['Groceries'],
        transactionValue: 100,
        transactionValueInPiastres: 10000,
        transactionType: 'W',
        autoGenerated: false,
        deletedAt: null,
      });
    }
    for (let i = 0; i < 10; i += 1) {
      docs.push({
        user: owner._id,
        date: priorYearDate,
        description: `Last Year Dining ${i}`,
        categories: ['Dining'],
        transactionValue: 200,
        transactionValueInPiastres: 20000,
        transactionType: 'W',
        autoGenerated: false,
        deletedAt: null,
      });
    }
    await Expenditure.insertMany(docs);

    await Paycheck.create({
      user: owner._id,
      period: `${currMonthDate.getUTCFullYear()}-${String(currMonthDate.getUTCMonth() + 1).padStart(2, '0')}`,
      payDate: currMonthDate,
      grossPay: 100000,
      grossPayInPiastres: 10000000,
      netPay: 80000,
      netPayInPiastres: 8000000,
    });

    const momRes = await request(app)
      .get('/api/analytics/comparisons?period=mom')
      .set('Authorization', `Bearer ${ownerToken}`);

    expect(momRes.status).toBe(200);
    expect(momRes.body.summary.currentSpendingInPiastres).toBe(6000000);
    expect(momRes.body.summary.priorSpendingInPiastres).toBe(4500000);
    expect(momRes.body.summary.spendingDeltaInPiastres).toBe(1500000);
    expect(momRes.body.summary.currentIncomeInPiastres).toBe(8000000);
    expect(momRes.body.summary.currentNetSavingsInPiastres).toBe(2000000);
    expect(momRes.body.categories[0].category).toBe('Groceries');

    const yoyRes = await request(app)
      .get('/api/analytics/comparisons?period=yoy')
      .set('Authorization', `Bearer ${ownerToken}`);

    expect(yoyRes.status).toBe(200);
    expect(yoyRes.body.summary.currentSpendingInPiastres).toBe(10500000);
    expect(yoyRes.body.summary.priorSpendingInPiastres).toBe(200000);
  });

  test('T8-API-1 & T8-API-2: BenchmarkHistory sync, stale outage fallback, backup exclusion, and GET /api/analytics/benchmarks with householdTwr', async () => {
    // Verify global BenchmarkHistory is excluded from tenant EJSON backup
    const exportedNames = COLLECTIONS_TO_EXPORT.map((c) => c.name);
    expect(exportedNames).not.toContain('benchmarkhistories');

    // Mock Yahoo v8 fetcher for GC=F ($2600 -> $2700) and EGP=X (48.0 -> 50.0)
    const ts1 = Math.floor(Date.parse('2026-12-01T00:00:00Z') / 1000);
    const ts2 = Math.floor(Date.parse('2026-12-02T00:00:00Z') / 1000);
    const mockFetcher = async (url) => {
      if (url.includes('GC%3DF')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            chart: { result: [{ timestamp: [ts1, ts2], indicators: { quote: [{ close: [2600, 2700] }] } }] },
          }),
        };
      }
      if (url.includes('EGP%3DX')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            chart: { result: [{ timestamp: [ts1, ts2], indicators: { quote: [{ close: [48, 50] }] } }] },
          }),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const syncRes = await benchmarkService.syncBenchmarks({ fetcher: mockFetcher });
    expect(syncRes.syncedSymbols).toEqual(expect.arrayContaining(['USD_EGP', 'GOLD_24K_EGP']));

    const goldDoc = await BenchmarkHistory.findOne({ symbol: 'GOLD_24K_EGP' }).lean();
    expect(goldDoc.label).toBe('COMEX Gold Futures–Derived EGP per Gram (24K Equivalent)');
    expect(goldDoc.bars[0].close).toBeCloseTo((2600 / 31.1035) * 48, 2);

    // Seed 2 snapshots + manual +20k reconciliation for owner -> expect 0% TWR
    const d1 = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const d2 = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await NetWorthSnapshot.create([
      {
        user: owner._id,
        snapshotDate: d1,
        netWorth: 100000,
        netWorthInPiastres: 10000000,
        liquidAssets: 100000,
        liquidAssetsInPiastres: 10000000,
      },
      {
        user: owner._id,
        snapshotDate: d2,
        netWorth: 120000,
        netWorthInPiastres: 12000000,
        liquidAssets: 120000,
        liquidAssetsInPiastres: 12000000,
      },
    ]);
    await Expenditure.create({
      user: owner._id,
      date: new Date(`${d2}T12:00:00Z`),
      description: '[Reconciliation] Opening adjustment',
      categories: ['Reconciliation'],
      transactionValue: 20000,
      transactionValueInPiastres: 2000000,
      transactionType: 'T',
      autoGenerated: false,
      runningBalances: { bank: 120000, cash: 0, prepaid: 0 },
      runningBalancesInPiastres: { bank: 12000000, cash: 0, prepaid: 0 },
    });

    // Simulate Yahoo 429 outage -> cached series preserved with status: 'stale'
    const failingFetcher = async () => ({ ok: false, status: 429 });
    await benchmarkService.syncBenchmarks({ fetcher: failingFetcher });

    const res = await request(app)
      .get('/api/analytics/benchmarks?range=90d')
      .set('Authorization', `Bearer ${ownerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.householdTwr).toBeDefined();
    expect(res.body.householdTwr.twrStatus).toBe('ok');
    expect(Array.isArray(res.body.householdTwr.series)).toBe(true);
    expect(res.body.householdTwr.series.length).toBeGreaterThanOrEqual(2);
    expect(res.body.householdTwr.series[1].periodReturnPct).toBe(0);

    expect(res.body.benchmarks.gold24kEgp.label).toBe(
      'COMEX Gold Futures–Derived EGP per Gram (24K Equivalent)'
    );
    expect(res.body.benchmarks.gold24kEgp.status).toBe('stale');
    expect(res.body.benchmarks.egx30.status).toBe('deferred');
  });

  test('T8-API-3 & T8-API-4: FIRE excludes primary residence, Income Mix, Anomalies, Viewer read-access & Tenant Isolation', async () => {
    await RealEstate.create([
      {
        user: owner._id,
        name: 'Primary Home',
        type: 'Residential',
        isPrimaryResidence: true,
        purchasePrice: 3000000,
        purchasePriceInPiastres: 300000000,
        currentValuation: 5000000,
        currentValuationInPiastres: 500000000,
        purchaseDate: new Date('2020-01-01T00:00:00Z'),
        status: 'Owned',
      },
      {
        user: owner._id,
        name: 'Rental Flat',
        type: 'Residential',
        isPrimaryResidence: false,
        purchasePrice: 1000000,
        purchasePriceInPiastres: 100000000,
        currentValuation: 1500000,
        currentValuationInPiastres: 150000000,
        purchaseDate: new Date('2022-01-01T00:00:00Z'),
        status: 'Owned',
      },
    ]);

    const fireRes = await request(app)
      .post('/api/analytics/fire-simulate')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        annualLivingSpending: 360000,
        projectedNetRentalIncome: 120000,
        monthlySavings: 20000,
        swrPct: 4,
      });

    expect(fireRes.status).toBe(200);
    expect(fireRes.body.derivedDefaults.excludedPrimaryResidenceValue).toBe(5000000);
    expect(fireRes.body.derivedDefaults.investableNetAssets).toBe(1500000);
    expect(fireRes.body.fireTarget).toBe(6000000);

    // Viewer can read all analytics endpoints including POST /fire-simulate
    const viewerFire = await request(app)
      .post('/api/analytics/fire-simulate')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ annualLivingSpending: 240000, swrPct: 4 });
    expect(viewerFire.status).toBe(200);
    expect(viewerFire.body.derivedDefaults.investableNetAssets).toBe(1500000);

    const viewerIncome = await request(app)
      .get('/api/analytics/income-mix?months=12')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(viewerIncome.status).toBe(200);

    const viewerAnomalies = await request(app)
      .get('/api/analytics/anomalies?months=12')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(viewerAnomalies.status).toBe(200);
    expect(viewerAnomalies.body.accountStatus).toBe('insufficient_history');

    // Tenant isolation: otherUser does not see owner's 1,500,000 investable assets
    const otherFire = await request(app)
      .post('/api/analytics/fire-simulate')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ annualLivingSpending: 240000, swrPct: 4 });
    expect(otherFire.status).toBe(200);
    expect(otherFire.body.derivedDefaults.investableNetAssets).toBe(0);
  });
});
