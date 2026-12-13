// backend/tests/unit/comprehensiveReportService.test.js
const mongoose = require('mongoose');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');
const {
  generateComprehensiveReport,
} = require('../../services/comprehensiveReportService');

const Paycheck = require('../../models/Paycheck');
const Expenditure = require('../../models/Expenditure');
const CreditCard = require('../../models/CreditCard');
const CardTransaction = require('../../models/CardTransaction');
const Trade = require('../../models/Trade');
const MutualFundTrade = require('../../models/MutualFundTrade');
const Gold = require('../../models/Gold');
const Certificate = require('../../models/Certificate');
const Currency = require('../../models/Currency');
const RealEstate = require('../../models/RealEstate');
const Budget = require('../../models/Budget');
const DebtPayoffPlan = require('../../models/DebtPayoffPlan');
const CategorizationRule = require('../../models/CategorizationRule');

describe('Comprehensive Financial Report Service Unit Tests [FEAT-003]', () => {
  let userId;

  beforeAll(async () => {
    await connect();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    userId = new mongoose.Types.ObjectId();
  });

  test('Test 1 (Paycheck Aggregation): aggregates gross, net, tax, insurance, and martyrs fund accurately', async () => {
    await Paycheck.create([
      {
        user: userId,
        payDate: new Date('2025-01-15T12:00:00.000Z'),
        period: '2025-01',
        grossSalary: 50000,
        netPay: 40000,
        taxDetails: { actualTax: 6000 },
        insuranceDetails: { actualEmployeeShare: 3975 },
        martyrsFund: 25,
      },
      {
        user: userId,
        payDate: new Date('2025-02-15T12:00:00.000Z'),
        period: '2025-02',
        grossSalary: 52000,
        netPay: 41500,
        taxDetails: { actualTax: 6400 },
        insuranceDetails: { actualEmployeeShare: 4075 },
        martyrsFund: 25,
      },
    ]);

    const report = await generateComprehensiveReport(userId, { startYear: 2025, endYear: 2025 });

    expect(report.payroll.totalGrossSalary).toBe(102000);
    expect(report.payroll.totalNetPay).toBe(81500);
    expect(report.payroll.totalTax).toBe(12400);
    expect(report.payroll.totalInsurance).toBe(8050);
    expect(report.payroll.totalMartyrsFund).toBe(50);
    expect(report.payroll.monthlyTrend).toHaveLength(2);
    expect(report.payroll.monthlyTrend[0].yearMonth).toBe('2025-01');
  });

  test('Test 2 (Expenditure Aggregation & Uncategorized Fallback): handles unwinding categories and groups empty/null under Uncategorized', async () => {
    await Expenditure.create([
      {
        user: userId,
        date: new Date('2025-03-10'),
        transactionValue: 1200,
        transactionType: 'W',
        categories: ['Groceries', 'Household'],
      },
      {
        user: userId,
        date: new Date('2025-03-15'),
        transactionValue: 800,
        transactionType: 'W',
        categories: ['Groceries'],
      },
      {
        user: userId,
        date: new Date('2025-03-20'),
        transactionValue: 500,
        transactionType: 'W',
        categories: [],
      },
    ]);

    const report = await generateComprehensiveReport(userId, { startYear: 2025, endYear: 2025 });

    expect(report.expenditures.totalSpent).toBe(2500);

    const groceriesCat = report.expenditures.spendByCategory.find(c => c.category === 'Groceries');
    const uncategorizedCat = report.expenditures.spendByCategory.find(c => c.category === 'Uncategorized');

    // AUD2-FUNC-008: Multi-category unsplit expense attributed once to primary category (no $unwind double-counting)
    expect(groceriesCat).toBeDefined();
    expect(groceriesCat.totalSpent).toBe(2000);
    expect(uncategorizedCat).toBeDefined();
    expect(uncategorizedCat.totalSpent).toBe(500);
    const totalByCat = report.expenditures.spendByCategory.reduce((s, c) => s + c.totalSpent, 0);
    expect(totalByCat).toBe(2500);
  });

  test('Test 3 (Investment Aggregation): verifies running average cost basis for equities & MF, gold net grams, and certificate principal', async () => {
    await Trade.create([
      {
        user: userId,
        date: new Date('2025-04-01'),
        stockCode: 'COMI',
        type: 'Buy',
        shares: 100,
        price: 20,
        totalValue: 2000,
        fees: 0,
      },
      {
        user: userId,
        date: new Date('2025-04-10'),
        stockCode: 'COMI',
        type: 'Buy',
        shares: 100,
        price: 30,
        totalValue: 3000,
        fees: 0,
      },
      {
        user: userId,
        date: new Date('2025-05-01'),
        stockCode: 'COMI',
        type: 'Sell',
        shares: 100,
        price: 35,
        totalValue: 3500,
        fees: 0,
      },
      {
        user: userId,
        date: new Date('2025-05-15'),
        stockCode: 'COMI',
        type: 'Dividend',
        price: 250,
        totalValue: 250,
      },
    ]);

    await MutualFundTrade.create([
      {
        user: userId,
        date: new Date('2025-04-05'),
        name: 'AZ Opportunity',
        code: 'AZO',
        type: 'Buy',
        units: 50,
        price: 10,
        totalValue: 500,
        fees: 0,
      },
      {
        user: userId,
        date: new Date('2025-05-10'),
        name: 'AZ Opportunity',
        code: 'AZO',
        type: 'Sell',
        units: 20,
        price: 15,
        totalValue: 300,
        fees: 0,
      },
    ]);

    await Gold.create({
      user: userId,
      item: 'Gold Bar 24k',
      karat: 24,
      weight: 20,
      price: 3500,
      paid: 70000,
      date: new Date('2025-02-01'),
      sellingDate: new Date('2025-06-01'),
    });

    await Certificate.create({
      user: userId,
      name: 'Platinum 3Y',
      amount: 100000,
      interest: 25,
      period: 36,
      startDate: new Date('2025-01-01'),
      maturityDate: new Date('2028-01-01'),
      status: 'active',
    });

    const report = await generateComprehensiveReport(userId, { startYear: 2025, endYear: 2025 });

    expect(report.investments.equities.realizedGains).toBe(1000);
    expect(report.investments.equities.dividendIncome).toBe(250);
    expect(report.investments.mutualFunds.realizedGains).toBe(100);
    expect(report.investments.certificates.totalPrincipalHeld).toBe(100000);
    // AUD2-FUNC-008: Pro-rata accrual over 364 elapsed days in 2025 (2025-01-01 -> 2025-12-31)
    expect(report.investments.certificates.estimatedAccruedInterest).toBeCloseTo(24931.51, 2);
  });

  test('Test 4 (Assets & Valuation Aggregation): verifies currency valuation in piastres and real estate metrics', async () => {
    await Currency.create({
      user: userId,
      name: 'US Dollar',
      currencyCode: 'USD',
      amount: 1000,
      price: 48000,
      currentValueInPiastres: 4950000,
      date: new Date('2025-03-01'),
    });

    await RealEstate.create({
      user: userId,
      name: 'Zayed Apartment',
      type: 'Residential',
      purchasePrice: 2500000,
      currentValuation: 3200000,
      purchaseDate: new Date('2024-06-01'),
      status: 'Owned',
    });

    const report = await generateComprehensiveReport(userId, { startYear: 2025, endYear: 2025 });

    expect(report.currency.totalForexValuationEGP).toBe(49500);
    expect(report.investments.realEstate.acquisitionCost).toBe(2500000);
    expect(report.investments.realEstate.currentMarketValue).toBe(3200000);
  });

  test('Test 5 (Debt & Budget Reconciliation): computes card balances, in-memory budget join, and payoff plan savings', async () => {
    const card = await CreditCard.create({
      user: userId,
      name: 'CIB Titanium',
      bank: 'CIB',
      billingCycleDay: 1,
      paymentDueDay: 25,
      limit: 50000,
      currentBalance: 12000,
    });

    await CardTransaction.create({
      user: userId,
      card: card._id,
      description: 'Dining expense',
      type: 'Purchase',
      amount: 4500,
      paidAmount: 2000,
      date: new Date('2025-04-10'),
    });

    await Budget.create({
      user: userId,
      category: 'Dining',
      amount: 5000,
      period: 'monthly',
      year: 2025,
      month: 4,
    });

    await Expenditure.create({
      user: userId,
      date: new Date('2025-04-15'),
      transactionValue: 3500,
      transactionType: 'W',
      categories: ['Dining'],
    });

    await DebtPayoffPlan.create({
      user: userId,
      strategy: 'snowball',
      monthlyBudget: 6000,
      monthlyBudgetInPiastres: 600000,
      cards: [{ cardId: card._id, balanceInPiastres: 1200000, minimumPaymentInPiastres: 60000, apr: 24 }],
      projectedPayoffDate: new Date('2026-08-01'),
      totalInterestSavedInPiastres: 450000,
      isActive: true,
    });

    const report = await generateComprehensiveReport(userId, { startYear: 2025, endYear: 2025 });

    expect(report.creditCards.totalLimit).toBe(50000);
    expect(report.creditCards.currentBalance).toBe(2500);
    expect(report.creditCards.periodCharged).toBe(4500);
    expect(report.creditCards.periodPaid).toBe(2000);

    expect(report.budget.categories).toHaveLength(1);
    expect(report.budget.categories[0].category).toBe('Dining');
    expect(report.budget.categories[0].actualSpent).toBe(3500);
    expect(report.budget.categories[0].utilizationPercentage).toBe(70);

    expect(report.debtPayoff.hasActivePlan).toBe(true);
    expect(report.debtPayoff.strategy).toBe('snowball');
    expect(report.debtPayoff.totalInterestSaved).toBe(4500);
  });

  test('Test 6 (Categorization Rules Coverage): computes active rules count and categorization percentage', async () => {
    await CategorizationRule.create([
      { user: userId, name: 'Uber Rule', category: 'Transportation', field: 'description', operator: 'contains', value: 'Uber', isActive: true },
      { user: userId, name: 'Carrefour Rule', category: 'Groceries', field: 'description', operator: 'contains', value: 'Carrefour', isActive: true },
      { user: userId, name: 'Inactive Rule', category: 'Other', field: 'description', operator: 'contains', value: 'Unknown', isActive: false },
    ]);

    await Expenditure.create([
      { user: userId, date: new Date('2025-05-01'), transactionValue: 300, transactionType: 'W', categories: ['Transportation'] },
      { user: userId, date: new Date('2025-05-02'), transactionValue: 400, transactionType: 'W', categories: ['Groceries'] },
      { user: userId, date: new Date('2025-05-03'), transactionValue: 150, transactionType: 'W', categories: ['Uncategorized'] },
      { user: userId, date: new Date('2025-05-04'), transactionValue: 200, transactionType: 'W', categories: ['Other'] },
    ]);

    const report = await generateComprehensiveReport(userId, { startYear: 2025, endYear: 2025 });

    expect(report.categorizationRules.activeRulesCount).toBe(2);
    expect(report.categorizationRules.autoCategorizationCoverage).toBe(50);
  });

  test('Test 7 (Sliding Window & Date Boundaries): strictly filters by periodStart and periodEnd', async () => {
    await Paycheck.create({
      user: userId,
      payDate: new Date('2025-06-01'),
      period: '2025-06',
      grossSalary: 20000,
      netPay: 18000,
    });
    await Paycheck.create([
      { user: userId, payDate: new Date('2024-12-31'), period: '2024-12', grossSalary: 15000, netPay: 13000 },
      { user: userId, payDate: new Date('2026-01-01'), period: '2026-01', grossSalary: 25000, netPay: 22000 },
    ]);

    const report = await generateComprehensiveReport(userId, { startYear: 2025, endYear: 2025 });

    expect(report.payroll.totalGrossSalary).toBe(20000);
    expect(report.payroll.totalNetPay).toBe(18000);
    expect(report.payroll.monthlyTrend).toHaveLength(1);
    expect(report.payroll.monthlyTrend[0].yearMonth).toBe('2025-06');
  });

  test('Test 8 (Lending Tracker Module 13 Integration): aggregates loans and excludes WrittenOff loans from receivables', async () => {
    const Person = require('../../models/Person');
    const Loan = require('../../models/Loan');

    const person = await Person.create({
      user: userId,
      name: 'Test Borrower',
    });

    // Active loan with transactions within 2025
    await Loan.create({
      user: userId,
      person: person._id,
      status: 'Active',
      transactions: [
        {
          type: 'borrow',
          amountInPiastres: 1000000,
          date: new Date('2025-03-01T12:00:00.000Z'),
        },
        {
          type: 'repay',
          amountInPiastres: 200000,
          date: new Date('2025-04-01T12:00:00.000Z'),
        },
      ],
    });

    // WrittenOff loan (must be excluded from totalOutstanding)
    await Loan.create({
      user: userId,
      person: person._id,
      status: 'WrittenOff',
      transactions: [
        {
          type: 'borrow',
          amountInPiastres: 500000,
          date: new Date('2025-05-01T12:00:00.000Z'),
        },
      ],
    });

    const report = await generateComprehensiveReport(userId, { startYear: 2025, endYear: 2025 });

    // AUD2-FUNC-008: Loans summary converted from raw piastres to EGP
    expect(report.loans).toBeDefined();
    expect(report.loans.totalBorrowed).toBe(15000);
    expect(report.loans.totalRepaid).toBe(2000);
    expect(report.loans.totalOutstanding).toBe(8000);
    expect(report.loans.topDebtors).toHaveLength(1);
    expect(report.loans.topDebtors[0].personName).toBe('Test Borrower');
  });
  test('Test 9 (Settlement Anti-Double-Counting): auto-credit expenditures from paycheck/gold/certificate settlements do not inflate Total Spent or distort Net Savings Rate', async () => {
    // 1. Create a paycheck with 50,000 gross, 40,000 net, 6,000 tax, 3,975 ins, 25 martyrs
    const paycheck = await Paycheck.create({
      user: userId,
      payDate: new Date('2025-02-15T12:00:00.000Z'),
      period: '2025-02',
      grossSalary: 50000,
      netPay: 40000,
      taxDetails: { actualTax: 6000 },
      insuranceDetails: { actualEmployeeShare: 3975 },
      martyrsFund: 25,
    });

    // 2. Auto-credit settlement expenditures (should be EXCLUDED from totalSpent and spendByCategory)
    await Expenditure.create([
      {
        user: userId,
        date: new Date('2025-02-15T12:00:00.000Z'),
        transactionValue: 40000,
        transactionValueInPiastres: 4000000,
        transactionType: 'T',
        paymentMethod: 'Bank',
        categories: ['Salary'],
        linkedPaycheckId: paycheck._id,
      },
      {
        user: userId,
        date: new Date('2025-02-18T12:00:00.000Z'),
        transactionValue: 20000,
        transactionValueInPiastres: 2000000,
        transactionType: 'T',
        paymentMethod: 'Cash',
        categories: ['Salary'],
        linkedGoldId: new mongoose.Types.ObjectId(),
      },
      {
        user: userId,
        date: new Date('2025-02-20T12:00:00.000Z'),
        transactionValue: 30000,
        transactionValueInPiastres: 3000000,
        transactionType: 'T',
        paymentMethod: 'Bank',
        categories: ['Salary'],
        linkedCertificateId: new mongoose.Types.ObjectId(),
      },
      // 3. Genuine expense (outflow): 10,000 EGP in Groceries
      {
        user: userId,
        date: new Date('2025-02-22T12:00:00.000Z'),
        transactionValue: 10000,
        transactionValueInPiastres: 1000000,
        transactionType: 'W',
        paymentMethod: 'Bank',
        categories: ['Groceries'],
      },
    ]);

    const report = await generateComprehensiveReport(userId, { startYear: 2025, endYear: 2025 });

    // Verify expenditures.totalSpent excludes the 90,000 of auto-credited inflows
    expect(report.expenditures.totalSpent).toBe(10000);

    // Verify spendByCategory has Groceries: 10,000 and NO Salary category spending
    const salarySpend = report.expenditures.spendByCategory.find(c => c.category === 'Salary');
    expect(salarySpend).toBeUndefined();

    const groceriesSpend = report.expenditures.spendByCategory.find(c => c.category === 'Groceries');
    expect(groceriesSpend).toBeDefined();
    expect(groceriesSpend.totalSpent).toBe(10000);

    // Total expenses = 10,000 spent + 6,000 tax + 3,975 ins + 25 martyrs = 20,000
    expect(report.kpi.totalExpenses).toBe(20000);

    // Savings rate = (50,000 gross - 20,000 expenses) / 50,000 * 100 = 60.0%
    expect(report.kpi.savingsRate).toBe(60.0);
  });
  test('Test 10 (Capital Deployments Partitioning): strictly isolates bridge capital deployments from living expenses and aggregates totalCapitalDeployed', async () => {
    // 1. Genuine living expense
    await Expenditure.create({
      user: userId,
      date: new Date('2025-03-01T12:00:00.000Z'),
      transactionValue: 5000,
      transactionValueInPiastres: 500000,
      transactionType: 'W',
      paymentMethod: 'Bank',
      categories: ['Groceries'],
      autoGenerated: false,
    });

    // 2. Bridge capital deployments (outflows)
    await Expenditure.create([
      {
        user: userId,
        date: new Date('2025-03-05T12:00:00.000Z'),
        transactionValue: 30000,
        transactionValueInPiastres: 3000000,
        transactionType: 'S',
        paymentMethod: 'Bank',
        categories: ['Investment'],
        autoGenerated: true,
        bridgeDirection: 'outflow',
        linkedGoldId: new mongoose.Types.ObjectId(),
      },
      {
        user: userId,
        date: new Date('2025-03-10T12:00:00.000Z'),
        transactionValue: 15000,
        transactionValueInPiastres: 1500000,
        transactionType: 'S',
        paymentMethod: 'Bank',
        categories: ['Investment'],
        autoGenerated: true,
        bridgeDirection: 'outflow',
        linkedTradeId: new mongoose.Types.ObjectId(),
      },
      {
        user: userId,
        date: new Date('2025-03-15T12:00:00.000Z'),
        transactionValue: 50000,
        transactionValueInPiastres: 5000000,
        transactionType: 'S',
        paymentMethod: 'Bank',
        categories: ['Investment'],
        autoGenerated: true,
        bridgeDirection: 'outflow',
        linkedCertificateId: new mongoose.Types.ObjectId(),
      },
    ]);

    const report = await generateComprehensiveReport(userId, { startYear: 2025, endYear: 2025 });

    // Living expenses (totalSpent) must ONLY be 5000, never contaminated with 95,000 capital deployments
    expect(report.expenditures.totalSpent).toBe(5000);
    expect(report.expenditures.capitalDeployments.totalCapitalDeployed).toBe(95000);
    expect(report.kpi.totalCapitalDeployed).toBe(95000);

    // Spend by category should not contain Investment
    const investmentSpend = report.expenditures.spendByCategory.find(c => c.category === 'Investment');
    expect(investmentSpend).toBeUndefined();
  });

  test('Test 11 (Option A Preservation): preserves manual user expenditures with transactionType T without excluding them from living expenses', async () => {
    // 1. Manual user entry with transactionType: 'T'
    await Expenditure.create({
      user: userId,
      date: new Date('2025-04-01T12:00:00.000Z'),
      transactionValue: 1200,
      transactionValueInPiastres: 120000,
      transactionType: 'T',
      paymentMethod: 'Cash',
      categories: ['Gifts & Donations'],
      autoGenerated: false,
    });

    // 2. Standard expense
    await Expenditure.create({
      user: userId,
      date: new Date('2025-04-05T12:00:00.000Z'),
      transactionValue: 3000,
      transactionValueInPiastres: 300000,
      transactionType: 'W',
      paymentMethod: 'Bank',
      categories: ['Dining'],
      autoGenerated: false,
    });

    const report = await generateComprehensiveReport(userId, { startYear: 2025, endYear: 2025 });

    // AUD2-FUNC-008: Only transactionType 'W' counts toward living totalSpent (top-ups 'T' excluded)
    expect(report.expenditures.totalSpent).toBe(3000);

    const giftSpend = report.expenditures.spendByCategory.find(c => c.category === 'Gifts & Donations');
    expect(giftSpend).toBeUndefined();

    const diningSpend = report.expenditures.spendByCategory.find(c => c.category === 'Dining');
    expect(diningSpend).toBeDefined();
    expect(diningSpend.totalSpent).toBe(3000);
  });

  test('Test 12 (Canonical Net Worth Parity & Sold Asset Exclusions): reconciles Net Worth with Liquid + Invested + Receivables - Liabilities and excludes sold Gold/RealEstate', async () => {
    const Person = require('../../models/Person');
    const Loan = require('../../models/Loan');

    // Liquid cash: 25,000 EGP bank + 5,000 EGP cash = 30,000 EGP
    await Expenditure.create({
      user: userId,
      date: new Date('2025-05-01T12:00:00.000Z'),
      transactionValue: 1000,
      transactionValueInPiastres: 100000,
      transactionType: 'W',
      paymentMethod: 'Bank',
      categories: ['Groceries'],
      runningBalances: { bank: 25000, cash: 5000, prepaid: 0 },
      runningBalancesInPiastres: { bank: 2500000, cash: 500000, prepaid: 0 },
    });

    // Active Certificate: 100,000 EGP
    await Certificate.create({
      user: userId,
      name: 'CD 3Y',
      amount: 100000,
      interest: 20,
      period: 36,
      startDate: new Date('2025-01-01'),
      maturityDate: new Date('2028-01-01'),
      status: 'active',
    });

    // Sold Gold (must subtract paid cost so totalCost === 0 and endHoldingGrams === 0)
    await Gold.create({
      user: userId,
      item: 'Sold Coin',
      karat: 21,
      weight: 8,
      price: 3000,
      paid: 24000,
      status: 'sold',
      date: new Date('2025-01-10'),
      sellingDate: new Date('2025-03-10'),
    });

    // Sold Real Estate (must be excluded from currentMarketValue) + Owned Real Estate (2,000,000)
    await RealEstate.create([
      {
        user: userId,
        name: 'Sold Flat',
        type: 'Residential',
        purchasePrice: 1000000,
        currentValuation: 1500000,
        purchaseDate: new Date('2024-01-01'),
        sellingDate: new Date('2025-04-01'),
        status: 'Sold',
      },
      {
        user: userId,
        name: 'Owned Villa',
        type: 'Residential',
        purchasePrice: 1800000,
        currentValuation: 2000000,
        purchaseDate: new Date('2024-06-01'),
        status: 'Owned',
      },
    ]);

    // Receivable: 10,000 EGP (1,000,000 piastres)
    const person = await Person.create({ user: userId, name: 'Debtor X' });
    await Loan.create({
      user: userId,
      person: person._id,
      status: 'Active',
      transactions: [{ type: 'borrow', amountInPiastres: 1000000, date: new Date('2025-02-01') }],
    });

    // Credit Card Liability: 4,000 EGP
    const card = await CreditCard.create({
      user: userId,
      name: 'CIB Card',
      bank: 'CIB',
      billingCycleDay: 1,
      paymentDueDay: 25,
      limit: 50000,
    });
    await CardTransaction.create({
      user: userId,
      card: card._id,
      description: 'Electronics',
      type: 'Purchase',
      amount: 4000,
      amountInPiastres: 400000,
      paidAmount: 0,
      paidAmountInPiastres: 0,
      status: 'Due',
      date: new Date('2025-05-05'),
    });

    const report = await generateComprehensiveReport(userId, { startYear: 2025, endYear: 2025 });

    // Sold gold cost & sold property excluded
    expect(report.investments.gold.endHoldingGrams).toBe(0);
    expect(report.investments.gold.totalCost).toBe(0);
    expect(report.investments.realEstate.currentMarketValue).toBe(2000000);
    expect(report.realEstateBreakdown.whole.count).toBe(1);

    // Canonical KPI reconciliation: 30,000 + 2,100,000 + 10,000 - 4,000 = 2,136,000
    expect(report.kpi.liquidAssets).toBe(30000);
    expect(report.kpi.investedAssets).toBe(2100000);
    expect(report.kpi.totalReceivables).toBe(10000);
    expect(report.kpi.totalLiabilities).toBe(4000);
    expect(report.kpi.netWorth).toBe(2136000);

    // topDebtors EGP balance populated
    expect(report.loans.topDebtors[0].balance).toBe(10000);

    // Live assetAllocation matches canonical holdings
    expect(report.assetAllocation.liquidCash).toBe(30000);
    expect(report.assetAllocation.certificates).toBe(100000);
    expect(report.assetAllocation.realEstate).toBe(2000000);
    expect(report.assetAllocation.receivables).toBe(10000);
  });
});
