// backend/tests/integration/a2_4bBatchingValidationDashboard.test.js
const request = require('supertest');
const mongoose = require('mongoose');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');
const app = require('../../server');
const { generateAccessToken } = require('../../utils/tokenUtils');

const User = require('../../models/User');
const CreditCard = require('../../models/CreditCard');
const CardTransaction = require('../../models/CardTransaction');
const Budget = require('../../models/Budget');
const Expenditure = require('../../models/Expenditure');
const Certificate = require('../../models/Certificate');
const Currency = require('../../models/Currency');
const Person = require('../../models/Person');
const Loan = require('../../models/Loan');
const { calculateBudgetProgress, calculateBudgetsProgressBatch } = require('../../utils/budgetCalculator');

describe('Phase A2-4b: Batching, Zod Validation (AUD2-BE-006) & GET /api/dashboard/summary', () => {
  let userA;
  let tokenA;
  let userB;
  let tokenB;
  let viewerTokenForA;

  beforeAll(async () => {
    await connect();
  }, 30000);

  beforeEach(async () => {
    await clearDatabase();

    userA = await User.create({
      username: 'dash_owner',
      email: 'dash_owner@example.com',
      password: 'Password123!',
      role: 'admin',
    });
    tokenA = generateAccessToken(userA);

    userB = await User.create({
      username: 'dash_other',
      email: 'dash_other@example.com',
      password: 'Password123!',
      role: 'manager',
    });
    tokenB = generateAccessToken(userB);

    viewerTokenForA = generateAccessToken({
      _id: userA._id,
      username: userA.username,
      role: 'viewer',
      isDelegatedSession: true,
      delegatedFrom: userB._id,
      delegationPermissions: 'view_only',
    });
  }, 15000);

  afterAll(async () => {
    await closeDatabase();
  });

  test('1. Batched GET /api/credit-cards/utilization & /overall-summary match exact multi-card totals', async () => {
    const card1 = await CreditCard.create({
      user: userA._id,
      name: 'Card One',
      bank: 'CIB',
      limit: 20000,
      billingCycleDay: 15,
      statementDay: 15,
      dueDay: 5,
    });
    const card2 = await CreditCard.create({
      user: userA._id,
      name: 'Card Two',
      bank: 'NBE',
      limit: 10000,
      billingCycleDay: 20,
      statementDay: 20,
      dueDay: 10,
    });

    await CardTransaction.create([
      {
        user: userA._id,
        card: card1._id,
        description: 'Purchase A',
        amount: 4000,
        amountInPiastres: 400000,
        paidAmount: 1000,
        paidAmountInPiastres: 100000,
        date: new Date(),
        type: 'Purchase',
        status: 'Partial',
      },
      {
        user: userA._id,
        card: card2._id,
        description: 'Installment B',
        amount: 6000,
        amountInPiastres: 600000,
        paidAmount: 0,
        paidAmountInPiastres: 0,
        date: new Date(),
        type: 'Installment',
        status: 'Due',
        installmentDetails: { months: 6, monthlyPrincipal: 1000, monthlyPrincipalInPiastres: 100000 },
      },
    ]);

    const utilRes = await request(app)
      .get('/api/credit-cards/utilization')
      .set('x-auth-token', tokenA);
    expect(utilRes.status).toBe(200);
    expect(utilRes.body.totalLimit).toBe(30000);
    expect(utilRes.body.totalBalance).toBe(9000);
    expect(utilRes.body.overallUtilization).toBeCloseTo(30, 1);

    const summaryRes = await request(app)
      .get('/api/credit-cards/overall-summary')
      .set('x-auth-token', tokenA);
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.totalLimit).toBe(30000);
    expect(summaryRes.body.totalOutstanding).toBe(9000);
    expect(summaryRes.body.totalAvailable).toBe(21000);
  });

  test('2. calculateBudgetsProgressBatch matches calculateBudgetProgress identically including splits', async () => {
    const budgets = await Budget.create([
      { user: userA._id, category: 'Food', period: 'monthly', year: 2026, month: 5, amount: 2000 },
      { user: userA._id, category: 'Transport', period: 'monthly', year: 2026, month: 5, amount: 1000 },
    ]);

    await Expenditure.create([
      {
        user: userA._id,
        date: new Date('2026-05-10T12:00:00.000Z'),
        description: 'Split Bill',
        transactionValue: 750,
        transactionValueInPiastres: 75000,
        transactionType: 'W',
        paymentMethod: 'Bank',
        splits: [
          { category: 'Food', amount: 500 },
          { category: 'Transport', amount: 250 },
        ],
      },
      {
        user: userA._id,
        date: new Date('2026-05-12T12:00:00.000Z'),
        description: 'Lunch',
        transactionValue: 200,
        transactionValueInPiastres: 20000,
        transactionType: 'W',
        paymentMethod: 'Cash',
        categories: ['Food'],
      },
    ]);

    const batched = await calculateBudgetsProgressBatch(userA._id, budgets);
    const individual0 = await calculateBudgetProgress(userA._id, budgets[0]);
    const individual1 = await calculateBudgetProgress(userA._id, budgets[1]);

    expect(batched).toHaveLength(2);
    expect(batched[0].spentAmount).toBe(individual0.spentAmount);
    expect(batched[0].spentAmount).toBe(700);
    expect(batched[1].spentAmount).toBe(individual1.spentAmount);
    expect(batched[1].spentAmount).toBe(250);
    expect(await calculateBudgetsProgressBatch(userA._id, [])).toEqual([]);
  });

  test('3. Missing Zod validate middleware returns 400 across all 7 hardened endpoints (AUD2-BE-006)', async () => {
    // 1a. GET /api/credit-cards/summary/:cardId invalid ObjectId
    const r1 = await request(app).get('/api/credit-cards/summary/not-an-object-id').set('x-auth-token', tokenA);
    expect(r1.status).toBe(400);

    // 1b. GET /api/credit-cards/statement-cycles/:cardId months > 60
    const fakeCardId = new mongoose.Types.ObjectId().toString();
    const r2 = await request(app).get(`/api/credit-cards/statement-cycles/${fakeCardId}?months=999`).set('x-auth-token', tokenA);
    expect(r2.status).toBe(400);

    // 2. DELETE /api/categories/:id invalid ObjectId
    const r3 = await request(app).delete('/api/categories/invalid-id').set('x-auth-token', tokenA);
    expect(r3.status).toBe(400);

    // 3. DELETE /api/lending/loans/:id/transactions/:txId invalid txId
    const r4 = await request(app)
      .delete(`/api/lending/loans/${fakeCardId}/transactions/not-a-valid-id`)
      .set('x-auth-token', tokenA);
    expect(r4.status).toBe(400);

    // 4. POST /api/mutual-funds/batch-prices invalid body (non-array names)
    const r5 = await request(app)
      .post('/api/mutual-funds/batch-prices')
      .set('x-auth-token', tokenA)
      .send({ names: 'not-an-array' });
    expect(r5.status).toBe(400);

    // 5. DELETE /api/social-insurance/:year invalid year
    const r6 = await request(app).delete('/api/social-insurance/not-a-year').set('x-auth-token', tokenA);
    expect(r6.status).toBe(400);

    // 6. GET /api/admin/backup/export invalid format
    const r7 = await request(app).get('/api/admin/backup/export?format=xml').set('x-auth-token', tokenA);
    expect(r7.status).toBe(400);

    // 7a. GET /api/reports/comprehensive startYear > endYear
    const r8 = await request(app)
      .get('/api/reports/comprehensive?startYear=2027&endYear=2025')
      .set('x-auth-token', tokenA);
    expect(r8.status).toBe(400);

    // 7b. GET /api/reports/tax-summary invalid year
    const r9 = await request(app).get('/api/reports/tax-summary?year=1800').set('x-auth-token', tokenA);
    expect(r9.status).toBe(400);
  });

  test('4. GET /api/dashboard/summary returns consolidated snapshot, isolates tenants, and supports delegated viewers', async () => {
    const now = new Date();
    const year = now.getUTCFullYear();
    const month = now.getUTCMonth() + 1;

    await Expenditure.create({
      user: userA._id,
      date: now,
      description: 'Opening Bank Balance',
      transactionValue: 50000,
      transactionValueInPiastres: 5000000,
      transactionType: 'T',
      paymentMethod: 'Bank',
      runningBalances: { bank: 50000, cash: 5000, prepaid: 0 },
      runningBalancesInPiastres: { bank: 5000000, cash: 500000, prepaid: 0 },
    });

    await Certificate.create({
      user: userA._id,
      name: '3Y CD',
      amount: 100000,
      amountInPiastres: 10000000,
      interest: 20,
      period: 36,
      startDate: new Date(Date.UTC(year - 1, 0, 1)),
      status: 'active',
    });

    await Currency.create({
      user: userA._id,
      name: 'USD',
      currencyCode: 'USD',
      amount: 100,
      price: 4800,
      priceInPiastres: 480000,
      purchaseRate: 48,
      currentRate: 50,
      currentValueInPiastres: 500000,
      date: now,
    });

    await Budget.create({
      user: userA._id,
      category: 'Food',
      period: 'monthly',
      year,
      month,
      amount: 3000,
    });

    const person = await Person.create({ user: userA._id, name: 'Friend' });
    await Loan.create({
      user: userA._id,
      person: person._id,
      status: 'Active',
      transactions: [{ type: 'borrow', amountInPiastres: 200000, date: now }],
    });

    const resA = await request(app).get('/api/dashboard/summary').set('x-auth-token', tokenA);
    expect(resA.status).toBe(200);
    expect(resA.body.success).toBe(true);
    expect(resA.body.data.savingsForex.totalCertValue).toBe(100000);
    expect(resA.body.data.savingsForex.activeCertCount).toBe(1);
    expect(resA.body.data.savingsForex.totalForexValue).toBe(5000);
    expect(resA.body.data.savingsForex.totalForexGainLoss).toBe(200);
    expect(resA.body.data.budgets).toHaveLength(1);
    expect(resA.body.data.lending.totalOutstanding).toBe(200000);
    expect(resA.body.data.netWorth.totalLiquidAssets).toBeGreaterThanOrEqual(55000);

    // Tenant isolation: User B sees zero of User A's assets
    const resB = await request(app).get('/api/dashboard/summary').set('x-auth-token', tokenB);
    expect(resB.status).toBe(200);
    expect(resB.body.data.savingsForex.totalCertValue).toBe(0);
    expect(resB.body.data.budgets).toHaveLength(0);

    // Delegated viewer session for User A can read User A's summary
    const resViewer = await request(app).get('/api/dashboard/summary').set('x-auth-token', viewerTokenForA);
    expect(resViewer.status).toBe(200);
    expect(resViewer.body.data.savingsForex.totalCertValue).toBe(100000);
  }, 15000);
});
