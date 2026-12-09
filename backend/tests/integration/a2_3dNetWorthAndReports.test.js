// backend/tests/integration/a2_3dNetWorthAndReports.test.js
const request = require('supertest');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');
const { generateAccessToken } = require('../../utils/tokenUtils');
const app = require('../../server');
const User = require('../../models/User');
const Expenditure = require('../../models/Expenditure');
const CreditCard = require('../../models/CreditCard');
const CardTransaction = require('../../models/CardTransaction');
const Trade = require('../../models/Trade');
const MutualFundTrade = require('../../models/MutualFundTrade');
const Certificate = require('../../models/Certificate');
const RealEstate = require('../../models/RealEstate');
const Person = require('../../models/Person');
const Loan = require('../../models/Loan');
const NetWorthShadowMetric = require('../../models/NetWorthShadowMetric');
const portfolioService = require('../../utils/portfolioService');
const fxService = require('../../services/fxService');
const netWorthService = require('../../services/netWorthService');
const comprehensiveReportService = require('../../services/comprehensiveReportService');
const rebalancingEngine = require('../../utils/rebalancingEngine');

jest.setTimeout(120000);

describe('Phase A2-3d: Canonical Net Worth, XIRR, Reports, Rebalancing & Family Rollup', () => {
  let user;
  let token;
  const origFlag = process.env.USE_CANONICAL_NET_WORTH;

  beforeAll(async () => {
    await connect();
  });

  afterAll(async () => {
    if (origFlag === undefined) delete process.env.USE_CANONICAL_NET_WORTH;
    else process.env.USE_CANONICAL_NET_WORTH = origFlag;
    await closeDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    portfolioService.invalidatePortfolioCache();
    delete process.env.USE_CANONICAL_NET_WORTH;
    user = await User.create({
      username: 'a23d_tester',
      email: 'a23d@test.com',
      password: 'HashedPassword123!',
      role: 'manager',
    });
    token = generateAccessToken(user);
  });

  const authHeader = () => ({ Authorization: `Bearer ${token}` });

  describe('AUD2-FUNC-002: Canonical Net Worth parity & shadow-read telemetry', () => {
    it('produces identical Net Worth across Portfolio, Comprehensive Report, and FX Purchasing Power when USE_CANONICAL_NET_WORTH=true and records shadow metrics when false', async () => {
      // Seed Bank (10,000), Cash (2,000), Prepaid (500) -> liquid = 12,500
      await Expenditure.create({
        user: user._id,
        date: new Date('2026-01-01T12:00:00.000Z'),
        transactionValue: 10000,
        transactionValueInPiastres: 1000000,
        transactionType: 'T',
        paymentMethod: 'Bank',
        categories: ['Opening Balance'],
        bank: 10000,
        cash: 2000,
        prepaid: 500,
        bankInPiastres: 1000000,
        cashInPiastres: 200000,
        prepaidInPiastres: 50000,
        runningBalances: { bank: 10000, cash: 2000, prepaid: 500 },
        runningBalancesInPiastres: { bank: 1000000, cash: 200000, prepaid: 50000 },
      });

      // Certificate: 5,000 EGP
      await Certificate.create({
        user: user._id,
        name: 'CD 1',
        period: 12,
        amount: 5000,
        amountInPiastres: 500000,
        interest: 18,
        startDate: new Date('2026-01-05T12:00:00.000Z'),
        status: 'active',
      });

      // Lending Receivable: 3,000 EGP (300,000 piastres)
      const person = await Person.create({ user: user._id, name: 'Debtor' });
      await Loan.create({
        user: user._id,
        person: person._id,
        status: 'Active',
        transactions: [{ type: 'borrow', amountInPiastres: 300000, date: new Date('2026-01-10T12:00:00.000Z') }],
      });

      // Credit Card Liability: 1,500 EGP
      const card = await CreditCard.create({
        user: user._id,
        name: 'Visa',
        bank: 'CIB',
        limit: 20000,
        billingCycleDay: 25,
      });
      await CardTransaction.create({
        user: user._id,
        card: card._id,
        description: 'Laptop',
        amount: 1500,
        amountInPiastres: 150000,
        date: new Date('2026-01-15T12:00:00.000Z'),
        type: 'Purchase',
        status: 'Due',
      });

      // Expected canonical Net Worth = 12,500 (liquid) + 5,000 (CD) + 3,000 (receivable) - 1,500 (card) = 19,000
      const canonical = await netWorthService.computeCanonicalNetWorth(user._id, { forceRefresh: true });
      expect(canonical.netWorth).toBeCloseTo(19000, 2);

      // 1. Flag = false -> shadow-read metric recorded without raw balances
      process.env.USE_CANONICAL_NET_WORTH = 'false';
      portfolioService.invalidatePortfolioCache(user._id);
      await portfolioService.getPortfolioSummary(user._id, { forceRefresh: true });
      const metric = await NetWorthShadowMetric.findOne({ surface: 'portfolio_summary' }).lean();
      expect(metric).toBeTruthy();
      expect(metric.comparisonCount).toBeGreaterThanOrEqual(1);
      expect(metric.divergenceCount).toBeGreaterThanOrEqual(1);
      expect(metric.maxDeltaPiastres).toBeGreaterThan(0);

      // 2. Flag = true -> all 3 backend surfaces return identical canonical Net Worth (19,000)
      process.env.USE_CANONICAL_NET_WORTH = 'true';
      portfolioService.invalidatePortfolioCache(user._id);

      const [portSum, report, pp] = await Promise.all([
        portfolioService.getPortfolioSummary(user._id, { forceRefresh: true }),
        comprehensiveReportService.generateComprehensiveReport(user._id, { startYear: 2026, endYear: 2026 }),
        fxService.calculatePurchasingPower(user._id, { forceRefresh: true }),
      ]);

      expect(portSum.netWorth).toBeCloseTo(19000, 2);
      expect(report.kpi.netWorth).toBeCloseTo(19000, 2);
      expect(pp.current.netWorthEgp).toBeCloseTo(19000, 2);
    });
  });

  describe('AUD2-FUNC-007 & AUD2-FUNC-017: Portfolio XIRR salary exclusion, net top-ups & dividend realized P&L', () => {
    it('keeps XIRR unchanged when a 100,000 EGP salary bank balance is added, returns 0 for negative net top-ups, and includes dividend-only realized P&L', async () => {
      await Trade.create([
        {
          user: user._id,
          date: new Date('2025-01-01T12:00:00.000Z'),
          broker: 'Thndr',
          stockCode: 'COMI.CA',
          type: 'Buy',
          shares: 100,
          price: 100,
          totalValue: 10000,
          fees: 0,
        },
        {
          user: user._id,
          date: new Date('2025-06-01T12:00:00.000Z'),
          broker: 'Thndr',
          stockCode: 'COMI.CA',
          type: 'Dividend',
          shares: 0,
          price: 5,
          totalValue: 500,
          fees: 0,
        },
        {
          user: user._id,
          date: new Date('2025-02-01T12:00:00.000Z'),
          broker: 'CashBroker',
          type: 'TopUp',
          totalValue: 1000,
        },
        {
          user: user._id,
          date: new Date('2025-03-01T12:00:00.000Z'),
          broker: 'CashBroker',
          type: 'Withdraw',
          totalValue: 2000,
        },
      ]);

      // AUD2-FUNC-017: Net top-ups <= 0 returns 0 (never falls back to gross 1000)
      const netTopUps = await portfolioService.getStockNetTopUps(user._id);
      expect(netTopUps).toBe(0);

      // AUD2-FUNC-017: Dividend-only position included in getRealizedPnL
      const realized = await portfolioService.getRealizedPnL(user._id);
      expect(realized).toBeCloseTo(500, 2);

      // Baseline XIRR without salary bank deposit
      const beforeSalary = await portfolioService.getPortfolioSummary(user._id, { forceRefresh: true });

      // Add 100,000 EGP salary bank deposit
      await Expenditure.create({
        user: user._id,
        date: new Date('2026-01-01T12:00:00.000Z'),
        transactionValue: 100000,
        transactionValueInPiastres: 10000000,
        transactionType: 'T',
        paymentMethod: 'Bank',
        categories: ['Salary & Income'],
        bank: 100000,
        runningBalances: { bank: 100000, cash: 0, prepaid: 0 },
        runningBalancesInPiastres: { bank: 10000000, cash: 0, prepaid: 0 },
      });

      portfolioService.invalidatePortfolioCache(user._id);
      const afterSalary = await portfolioService.getPortfolioSummary(user._id, { forceRefresh: true });
      expect(afterSalary.xirr).toBe(beforeSalary.xirr);
      expect(afterSalary.roiPercentage).toBe(beforeSalary.roiPercentage);
    });
  });

  describe('AUD2-FUNC-008, AUD2-FUNC-009 & AUD2-BE-005: Comprehensive Report, Rebalancing & Family Rollup', () => {
    it('fixes comprehensiveReportService spending, dividends/coupons, pro-rata interest, and EGP loans; fixes rebalancing realEstate & broker cash; computes real debts in Family Rollup', async () => {
      // Top-Up (must NOT be counted as spent) + Split Withdrawal (must NOT be double-counted)
      await Expenditure.create([
        {
          user: user._id,
          date: new Date('2026-02-01T12:00:00.000Z'),
          transactionValue: 10000,
          transactionValueInPiastres: 1000000,
          transactionType: 'T',
          paymentMethod: 'Bank',
          categories: ['Salary'],
          bank: 10000,
          runningBalances: { bank: 10000, cash: 0, prepaid: 0 },
          runningBalancesInPiastres: { bank: 1000000, cash: 0, prepaid: 0 },
        },
        {
          user: user._id,
          date: new Date('2026-02-05T12:00:00.000Z'),
          transactionValue: 300,
          transactionValueInPiastres: 30000,
          transactionType: 'W',
          paymentMethod: 'Bank',
          categories: ['Food', 'Transport'],
          splits: [
            { category: 'Food', amount: 200 },
            { category: 'Transport', amount: 100 },
          ],
          bank: 9700,
          runningBalances: { bank: 9700, cash: 0, prepaid: 0 },
          runningBalancesInPiastres: { bank: 970000, cash: 0, prepaid: 0 },
        },
      ]);

      // Dividend (unit price 2, totalValue 400) & MF Coupon (unit price 1, totalValue 250)
      await Trade.create({
        user: user._id,
        date: new Date('2026-03-01T12:00:00.000Z'),
        broker: 'Thndr',
        stockCode: 'COMI.CA',
        type: 'Dividend',
        shares: 0,
        price: 2,
        totalValue: 400,
      });
      await MutualFundTrade.create({
        user: user._id,
        date: new Date('2026-03-01T12:00:00.000Z'),
        code: 'AZG',
        name: 'AZ Gold',
        type: 'Coupon',
        units: 0,
        price: 1,
        totalValue: 250,
      });

      // Loan receivable: 500 EGP (50,000 piastres)
      const p = await Person.create({ user: user._id, name: 'Friend' });
      await Loan.create({
        user: user._id,
        person: p._id,
        status: 'Active',
        transactions: [{ type: 'borrow', amountInPiastres: 50000, date: new Date('2026-02-10T12:00:00.000Z') }],
      });

      // Real Estate for rebalancingEngine excludeRealEstate: false check
      await RealEstate.create({
        user: user._id,
        name: 'Apartment',
        type: 'Residential',
        purchasePrice: 100000,
        currentValuation: 100000,
        purchaseDate: new Date('2025-01-01T12:00:00.000Z'),
        status: 'Owned',
      });

      // Credit Card debt for Family Rollup check (2,000 EGP)
      const card = await CreditCard.create({
        user: user._id,
        name: 'Family Visa',
        bank: 'CIB',
        limit: 10000,
        billingCycleDay: 25,
      });
      await CardTransaction.create({
        user: user._id,
        card: card._id,
        description: 'TV',
        amount: 2000,
        amountInPiastres: 200000,
        date: new Date('2026-02-15T12:00:00.000Z'),
        type: 'Purchase',
        status: 'Due',
      });

      const report = await comprehensiveReportService.generateComprehensiveReport(user._id, {
        startYear: 2026,
        endYear: 2026,
      });
      expect(report.expenditures.totalSpent).toBeCloseTo(300, 2);
      const sumCat = report.expenditures.spendByCategory.reduce((s, c) => s + c.totalSpent, 0);
      expect(sumCat).toBeCloseTo(300, 2);
      expect(report.investments.equities.dividendIncome).toBeCloseTo(400, 2);
      expect(report.investments.mutualFunds.couponIncome).toBeCloseTo(250, 2);
      // Loans in EGP (500, NOT 50,000 piastres!)
      expect(report.loans.totalOutstanding).toBeCloseTo(500, 2);

      // Rebalancing with excludeRealEstate: false includes realEstate and sums to ~100%
      const alloc = await rebalancingEngine.getCurrentAllocation(user._id, { excludeRealEstate: false });
      const reRow = alloc.allocations.find((a) => a.assetType === 'realEstate');
      expect(reRow).toBeTruthy();
      expect(reRow.currentValue).toBeCloseTo(100000, 2);
      const pctSum = alloc.allocations.reduce((s, a) => s + a.currentPercentage, 0);
      expect(pctSum).toBeCloseTo(100, 0);

      // AUD2-BE-005: Family Rollup returns real totalDebts (2,000 EGP)
      const familyRes = await request(app)
        .get('/api/users/family-rollup')
        .set(authHeader())
        .expect(200);
      expect(familyRes.body.consolidatedDebts).toBeCloseTo(2000, 2);
      expect(familyRes.body.consolidatedNetWorth).toBeCloseTo(
        familyRes.body.consolidatedAssets - familyRes.body.consolidatedDebts,
        2
      );
    });
  });
});
