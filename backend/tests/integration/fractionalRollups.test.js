// backend/tests/integration/fractionalRollups.test.js
const mongoose = require('mongoose');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');

const FractionalProperty = require('../../models/FractionalProperty');
const RealEstate = require('../../models/RealEstate');
const portfolioService = require('../../utils/portfolioService');
const netWorthService = require('../../services/netWorthService');
const notificationService = require('../../services/notificationService');
const cashFlowRunwayService = require('../../services/cashFlowRunwayService');
const comprehensiveReportService = require('../../services/comprehensiveReportService');
const { buildEjsonBackup, COLLECTIONS_TO_EXPORT } = require('../../utils/backupExporter');
const { importBackupBuffer } = require('../../utils/backupImporter');

jest.setTimeout(45000);

describe('Initiative 03 Phase F2: Fractional Real Estate Cross-Module Roll-Ups (Real RS)', () => {
  let userId;

  beforeAll(async () => {
    await connect();
  }, 60000);

  beforeEach(async () => {
    await clearDatabase();
    userId = new mongoose.Types.ObjectId();
    portfolioService.invalidatePortfolioCache(userId);
  });

  afterAll(async () => {
    await closeDatabase();
  });

  test('T1: Portfolio holdings, Net Worth, XIRR cash flows & Realized P&L roll up SAFE market value + Nawy paid capital + exited positions (R1, NFR1)', async () => {
    // 1. Active SAFE: 10 shares @ 50k, 4 sold for +30k P&L, 6 remaining @ 55k = 330k market value, +9k net rent
    await FractionalProperty.create({
      user: userId,
      provider: 'SAFE_Madinet_Masr',
      fundingType: 'fully_funded',
      propertyName: 'Sarai SAFE',
      totalShares: 10,
      unitPurchasePrice: 50000,
      unitPurchasePriceInPiastres: 5000000,
      currentUnitPrice: 55000,
      currentUnitPriceInPiastres: 5500000,
      purchaseDate: new Date('2026-01-15T12:00:00Z'),
      downPayment: 500000,
      downPaymentInPiastres: 50000000,
      totalContractPrice: 500000,
      totalContractPriceInPiastres: 50000000,
      status: 'partially_exited',
      rentalPayouts: [
        {
          date: new Date('2026-04-01T12:00:00Z'),
          grossAmount: 10000,
          grossAmountInPiastres: 1000000,
          fees: 500,
          feesInPiastres: 50000,
          tax: 500,
          taxInPiastres: 50000,
          netPayout: 9000,
          netPayoutInPiastres: 900000,
        },
      ],
      exits: [
        {
          exitType: 'share_sale',
          date: new Date('2026-06-01T12:00:00Z'),
          sharesSold: 4,
          salePrice: 240000,
          salePriceInPiastres: 24000000,
          fees: 10000,
          feesInPiastres: 1000000,
          netProceeds: 230000,
          netProceedsInPiastres: 23000000,
          costBasis: 200000,
          costBasisInPiastres: 20000000,
          realizedPnL: 30000,
          realizedPnLInPiastres: 3000000,
        },
      ],
    });

    // 2. Active Nawy Installment: 200k contract, 50k paid, 240k est market value -> Net Worth = 50k ONLY!
    await FractionalProperty.create({
      user: userId,
      provider: 'Nawy_Shares',
      fundingType: 'installment',
      propertyName: 'Zed East Share',
      totalShares: 1,
      unitPurchasePrice: 200000,
      unitPurchasePriceInPiastres: 20000000,
      currentUnitPrice: 240000,
      currentUnitPriceInPiastres: 24000000,
      purchaseDate: new Date('2026-02-01T12:00:00Z'),
      downPayment: 50000,
      downPaymentInPiastres: 5000000,
      totalContractPrice: 200000,
      totalContractPriceInPiastres: 20000000,
      status: 'active',
    });

    // 3. Fully Exited Nawy position (+12,500 EGP realized P&L) -> excluded from holdings, INCLUDED in cash flows & realizedPnL
    await FractionalProperty.create({
      user: userId,
      provider: 'Nawy_Shares',
      fundingType: 'installment',
      propertyName: 'Exited Nawy Share',
      totalShares: 1,
      unitPurchasePrice: 200000,
      unitPurchasePriceInPiastres: 20000000,
      currentUnitPrice: 200000,
      currentUnitPriceInPiastres: 20000000,
      purchaseDate: new Date('2025-06-01T12:00:00Z'),
      downPayment: 50000,
      downPaymentInPiastres: 5000000,
      totalContractPrice: 200000,
      totalContractPriceInPiastres: 20000000,
      status: 'exited',
      exits: [
        {
          exitType: 'early_resale',
          date: new Date('2026-03-01T12:00:00Z'),
          sharesSold: 1,
          salePrice: 67500,
          salePriceInPiastres: 6750000,
          fees: 5000,
          feesInPiastres: 500000,
          netProceeds: 62500,
          netProceedsInPiastres: 6250000,
          costBasis: 50000,
          costBasisInPiastres: 5000000,
          realizedPnL: 12500,
          realizedPnLInPiastres: 1250000,
        },
      ],
    });

    const holdings = await portfolioService.getAllHoldings(userId);
    const reHoldings = holdings.filter((h) => h.assetType === 'Real Estate');
    expect(reHoldings).toHaveLength(2); // Exited position excluded from active holdings
    const totalReValue = reHoldings.reduce((s, h) => s + h.currentValue, 0);
    // 330,000 (6 SAFE shares @ 55k) + 50,000 (Nawy paid capital only) = 380,000 EGP
    expect(totalReValue).toBe(380000);

    const nw = await netWorthService.computeCanonicalNetWorth(userId, { holdings });
    expect(nw.investedMarketValue).toBe(380000);
    expect(nw.netWorth).toBe(380000);

    const realized = await portfolioService.getRealizedPnL(userId);
    // 30,000 (SAFE partial exit) + 9,000 (SAFE net rent) + 12,500 (Exited Nawy early resale) = 51,500
    expect(realized).toBe(51500);

    const cashFlows = await portfolioService.getPortfolioCashFlows(userId, 380000);
    expect(cashFlows.some((cf) => cf.amount === 62500)).toBe(true); // Exited Nawy net proceeds present
    expect(cashFlows.some((cf) => cf.amount === 9000)).toBe(true); // SAFE net rent present
  });

  test('T2: Notification Bell & 30/90-day Cash Flow Runway surface pending Nawy installments only (R2, R3)', async () => {
    const now = new Date('2026-12-12T12:00:00Z');
    const msDay = 24 * 60 * 60 * 1000;

    const prop = await FractionalProperty.create({
      user: userId,
      provider: 'Nawy_Shares',
      fundingType: 'installment',
      propertyName: 'Marakez Off-Plan',
      totalShares: 1,
      unitPurchasePrice: 200000,
      unitPurchasePriceInPiastres: 20000000,
      currentUnitPrice: 200000,
      currentUnitPriceInPiastres: 20000000,
      purchaseDate: new Date('2026-01-01T12:00:00Z'),
      downPayment: 50000,
      downPaymentInPiastres: 5000000,
      totalContractPrice: 200000,
      totalContractPriceInPiastres: 20000000,
      status: 'active',
      installments: [
        { dueDate: new Date(now.getTime() - 2 * msDay), amount: 10000, amountInPiastres: 1000000, status: 'pending' },
        { dueDate: new Date(now.getTime() + 5 * msDay), amount: 20000, amountInPiastres: 2000000, status: 'pending' },
        { dueDate: new Date(now.getTime() + 15 * msDay), amount: 30000, amountInPiastres: 3000000, status: 'pending' },
        { dueDate: new Date(now.getTime() + 60 * msDay), amount: 40000, amountInPiastres: 4000000, status: 'pending' },
        { dueDate: new Date(now.getTime() + 3 * msDay), amount: 15000, amountInPiastres: 1500000, status: 'paid' },
        { dueDate: new Date(now.getTime() + 4 * msDay), amount: 15000, amountInPiastres: 1500000, status: 'cancelled' },
      ],
    });

    const notif = await notificationService.getUpcomingNotifications(userId, 7, now);
    const fracAlerts = notif.items.filter((i) => i.type === 'fractional_installment');
    expect(fracAlerts).toHaveLength(2); // -2d overdue + +5d upcoming (excludes paid/cancelled & >7d)
    expect(fracAlerts[0].severity).toBe('overdue');
    expect(fracAlerts[0].amount).toBe(10000);
    expect(fracAlerts[0].link).toBe(`/real-estate/fractional/${prop._id}`);
    expect(fracAlerts[1].severity).toBe('upcoming');
    expect(fracAlerts[1].amount).toBe(20000);

    const runway30 = await cashFlowRunwayService.getCashFlowRunway(userId, 30, now);
    // 30d window includes +5d (20k) + +15d (30k) = 50,000 EGP
    expect(runway30.projectedOutflows).toBe(50000);

    const runway90 = await cashFlowRunwayService.getCashFlowRunway(userId, 90, now);
    // 90d window adds +60d (40k) = 90,000 EGP
    expect(runway90.projectedOutflows).toBe(90000);
  });

  test('T3: Comprehensive Report Whole vs Fractional breakdown & real EJSON backup round-trip (R4, R5)', async () => {
    expect(COLLECTIONS_TO_EXPORT).toContain('fractionalproperties');

    await RealEstate.create({
      user: userId,
      name: 'Maadi Whole Apt',
      type: 'Residential',
      purchasePrice: 900000,
      purchasePriceInPiastres: 90000000,
      currentValuation: 1000000,
      currentValuationInPiastres: 100000000,
      purchaseDate: new Date('2026-01-10T12:00:00Z'),
      status: 'Owned',
    });

    const createdFrac = await FractionalProperty.create({
      user: userId,
      provider: 'SAFE_Madinet_Masr',
      fundingType: 'fully_funded',
      propertyName: 'Taj City SAFE',
      totalShares: 10,
      unitPurchasePrice: 50000,
      unitPurchasePriceInPiastres: 5000000,
      currentUnitPrice: 55000,
      currentUnitPriceInPiastres: 5500000,
      purchaseDate: new Date('2026-02-10T12:00:00Z'),
      downPayment: 500000,
      downPaymentInPiastres: 50000000,
      totalContractPrice: 500000,
      totalContractPriceInPiastres: 50000000,
      status: 'active',
      rentalPayouts: [
        {
          date: new Date('2026-04-01T12:00:00Z'),
          grossAmount: 9000,
          grossAmountInPiastres: 900000,
          netPayout: 9000,
          netPayoutInPiastres: 900000,
        },
      ],
    });

    const report = await comprehensiveReportService.generateComprehensiveReport(userId, {
      startYear: 2026,
      endYear: 2026,
    });
    expect(report.investments.realEstate.currentMarketValue).toBe(1550000); // 1M whole + 550k SAFE
    expect(report.realEstateBreakdown.whole.count).toBe(1);
    expect(report.realEstateBreakdown.whole.marketValue).toBe(1000000);
    expect(report.realEstateBreakdown.fractional.count).toBe(1);
    expect(report.realEstateBreakdown.fractional.netWorthEquity).toBe(550000);
    expect(report.realEstateBreakdown.fractional.cumulativeNetRent).toBe(9000);

    // Real EJSON backup export -> wipe collection -> importBackupBuffer round-trip
    const ejsonString = await buildEjsonBackup(userId.toString());
    await FractionalProperty.deleteMany({});
    expect(await FractionalProperty.countDocuments({})).toBe(0);

    await importBackupBuffer(Buffer.from(ejsonString, 'utf-8'), {
      dryRun: false,
      allowUsers: false,
      userId: userId.toString(),
    });

    const restored = await FractionalProperty.findById(createdFrac._id).lean();
    expect(restored).not.toBeNull();
    expect(restored.propertyName).toBe('Taj City SAFE');
    expect(restored.totalContractPriceInPiastres).toBe(50000000);
    expect(restored.rentalPayouts).toHaveLength(1);
    expect(restored.rentalPayouts[0].netPayoutInPiastres).toBe(900000);
  });
});
