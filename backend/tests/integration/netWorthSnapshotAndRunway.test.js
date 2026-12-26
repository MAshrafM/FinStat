// backend/tests/integration/netWorthSnapshotAndRunway.test.js
const express = require('express');
const request = require('supertest');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');
const User = require('../../models/User');
const Expenditure = require('../../models/Expenditure');
const RecurringBill = require('../../models/RecurringBill');
const CreditCard = require('../../models/CreditCard');
const CardTransaction = require('../../models/CardTransaction');
const Certificate = require('../../models/Certificate');
const Paycheck = require('../../models/Paycheck');
const NetWorthSnapshot = require('../../models/NetWorthSnapshot');
const errorHandler = require('../../middleware/errorHandler');
const { runDailyNetWorthSnapshots } = require('../../services/netWorthSnapshotService');
const { runDailyMaintenance } = require('../../jobs/dailyMaintenanceJob');

let mockActiveUserId = null;

jest.mock('../../middleware/auth', () => (req, res, next) => {
  req.user = { id: mockActiveUserId.toString(), role: 'manager' };
  req.effectiveUserId = mockActiveUserId.toString();
  req.canModify = true;
  next();
});

const dashboardRouter = require('../../routes/dashboard');

const buildApp = () => {
  const app = express();
  app.use(express.json());
  app.use('/api/dashboard', dashboardRouter);
  app.use(errorHandler);
  return app;
};

describe('Phase A2-8b-2 (FEAT2-006): NetWorthSnapshot & 30/90-Day Cash Flow Runway (Real RS)', () => {
  let app;
  let userA;
  let userB;

  beforeAll(async () => {
    await connect();
    await NetWorthSnapshot.syncIndexes();
    app = buildApp();
  }, 60000);

  afterAll(async () => {
    await closeDatabase();
  }, 30000);

  beforeEach(async () => {
    await clearDatabase();
    userA = await User.create({
      username: 'nw_user_a',
      email: 'nw_a@finstat.test',
      password: 'Password123!',
      role: 'manager',
    });
    userB = await User.create({
      username: 'nw_user_b',
      email: 'nw_b@finstat.test',
      password: 'Password123!',
      role: 'manager',
    });
    mockActiveUserId = userA._id;
  });

  describe('T1: NetWorthSnapshot Idempotency & Daily Maintenance Integration', () => {
    test('double-running runDailyNetWorthSnapshots & runDailyMaintenance produces exactly 1 snapshot per user per UTC day with piastre accuracy', async () => {
      await Expenditure.create({
        user: userA._id,
        date: new Date('2026-03-01T12:00:00Z'),
        bank: 50000,
        bankInPiastres: 5000000,
        cash: 2500,
        cashInPiastres: 250000,
        prepaid: 0,
        runningBalances: { bank: 50000, cash: 2500, prepaid: 0 },
        runningBalancesInPiastres: { bank: 5000000, cash: 250000, prepaid: 0 },
        transactionValue: 52500,
        transactionValueInPiastres: 5250000,
        transactionType: 'T',
        paymentMethod: 'Bank',
        categories: ['Salary'],
        description: 'Liquid Cash Seed',
      });

      const asOf = new Date('2026-03-10T02:00:00Z');
      const run1 = await runDailyNetWorthSnapshots(asOf);
      const run2 = await runDailyMaintenance(asOf);

      expect(run1.processedCount).toBe(2);
      expect(run1.errorCount).toBe(0);
      expect(run2.netWorthSnapshots.processedCount).toBe(2);

      const userASnapshots = await NetWorthSnapshot.find({ user: userA._id }).lean();
      expect(userASnapshots).toHaveLength(1);
      expect(userASnapshots[0].snapshotDate).toBe('2026-03-10');
      expect(userASnapshots[0].netWorth).toBe(52500);
      expect(userASnapshots[0].netWorthInPiastres).toBe(5250000);
    });
  });

  describe('T2: GET /api/dashboard/net-worth-history', () => {
    test('returns chronological snapshots with range filtering, delta math, tenant isolation, and 400 on invalid range', async () => {
      const today = new Date();
      const daysAgo = (n) => {
        const d = new Date(today.getTime() - n * 24 * 60 * 60 * 1000);
        return d.toISOString().slice(0, 10);
      };

      await Expenditure.create({
        user: userA._id,
        date: today,
        bank: 120000,
        bankInPiastres: 12000000,
        cash: 0,
        prepaid: 0,
        runningBalances: { bank: 120000, cash: 0, prepaid: 0 },
        runningBalancesInPiastres: { bank: 12000000, cash: 0, prepaid: 0 },
        transactionValue: 120000,
        transactionValueInPiastres: 12000000,
        transactionType: 'T',
        paymentMethod: 'Bank',
        categories: ['Salary'],
        description: 'Current Cash',
      });

      await NetWorthSnapshot.create([
        {
          user: userA._id,
          snapshotDate: daysAgo(60),
          netWorth: 80000,
          netWorthInPiastres: 8000000,
        },
        {
          user: userA._id,
          snapshotDate: daysAgo(10),
          netWorth: 100000,
          netWorthInPiastres: 10000000,
        },
        {
          user: userB._id,
          snapshotDate: daysAgo(5),
          netWorth: 999999,
          netWorthInPiastres: 99999900,
        },
      ]);

      // 30d excludes the 60-day-old snapshot and includes 10d ago + today's auto-captured snapshot
      const res30 = await request(app).get('/api/dashboard/net-worth-history?range=30d');
      expect(res30.status).toBe(200);
      expect(res30.body.data.snapshots).toHaveLength(2);
      expect(res30.body.data.summary.startNetWorth).toBe(100000);
      expect(res30.body.data.summary.latestNetWorth).toBe(120000);
      expect(res30.body.data.summary.changeEgp).toBe(20000);
      expect(res30.body.data.summary.changePct).toBe(20);

      // 90d includes all 3 User A snapshots, never User B
      const res90 = await request(app).get('/api/dashboard/net-worth-history?range=90d');
      expect(res90.status).toBe(200);
      expect(res90.body.data.snapshots).toHaveLength(3);
      expect(res90.body.data.summary.changeEgp).toBe(40000);
      expect(res90.body.data.summary.changePct).toBe(50);

      // Invalid range -> 400
      const badRange = await request(app).get('/api/dashboard/net-worth-history?range=7d');
      expect(badRange.status).toBe(400);
    });
  });

  describe('T3: GET /api/dashboard/cash-flow-runway', () => {
    test('projects 30d and 90d inflows/outflows (bills, card dues, cert payout, paycheck baseline) and returns 400 on invalid days', async () => {
      const now = new Date();
      const plusDays = (n) => new Date(now.getTime() + n * 24 * 60 * 60 * 1000);
      const minusDays = (n) => new Date(now.getTime() - n * 24 * 60 * 60 * 1000);

      // Starting liquid cash = 20,000 EGP
      await Expenditure.create({
        user: userA._id,
        date: minusDays(2),
        bank: 20000,
        bankInPiastres: 2000000,
        cash: 0,
        prepaid: 0,
        runningBalances: { bank: 20000, cash: 0, prepaid: 0 },
        transactionValue: 20000,
        transactionValueInPiastres: 2000000,
        transactionType: 'T',
        paymentMethod: 'Bank',
        categories: ['Salary'],
        description: 'Liquid Cash',
      });

      // Active monthly recurring bill = 3,000 EGP due in 5 days
      await RecurringBill.create({
        user: userA._id,
        name: 'Rent & Internet',
        category: 'Utilities',
        amount: 3000,
        amountInPiastres: 300000,
        frequency: 'monthly',
        dueDay: Math.min(28, plusDays(5).getUTCDate()),
        nextDueDate: plusDays(5),
        paymentMethod: 'Bank',
        isActive: true,
      });

      // Active credit card with 2,000 EGP due this cycle
      const card = await CreditCard.create({
        user: userA._id,
        name: 'CIB Titanium',
        bank: 'CIB',
        last4: '5566',
        limit: 50000,
        billingCycleDay: 25,
        dueDay: 15,
      });
      await CardTransaction.create({
        user: userA._id,
        card: card._id,
        date: now,
        description: 'Electronics',
        amount: 2000,
        amountInPiastres: 200000,
        type: 'Purchase',
        status: 'Due',
      });

      // Active monthly certificate (120,000 EGP @ 12% -> 1,200 EGP/mo)
      await Certificate.create({
        user: userA._id,
        name: 'NBE Platinum',
        period: 12,
        amount: 120000,
        amountInPiastres: 12000000,
        interest: 12,
        payoutInterval: 'monthly',
        startDate: minusDays(20),
        maturityDate: plusDays(345),
        status: 'active',
      });

      // Recent paycheck (netSalary = 15,000 EGP)
      const recentPayDate = minusDays(15);
      await Paycheck.create({
        user: userA._id,
        period: recentPayDate.toISOString().slice(0, 7),
        payDate: recentPayDate,
        grossSalary: 18000,
        netSalary: 15000,
        netPay: 15000,
      });

      const res30 = await request(app).get('/api/dashboard/cash-flow-runway?days=30');
      expect(res30.status).toBe(200);
      expect(res30.body.data.startingLiquidCash).toBe(20000);
      expect(res30.body.data.projectedOutflows).toBeGreaterThanOrEqual(5000);
      expect(res30.body.data.projectedInflows).toBeGreaterThanOrEqual(16200);
      expect(res30.body.data.status).toBe('Healthy');
      expect(res30.body.data.events.length).toBeGreaterThanOrEqual(3);

      const res90 = await request(app).get('/api/dashboard/cash-flow-runway?days=90');
      expect(res90.status).toBe(200);
      expect(res90.body.data.days).toBe(90);
      expect(res90.body.data.projectedInflows).toBeGreaterThan(res30.body.data.projectedInflows);

      const badDays = await request(app).get('/api/dashboard/cash-flow-runway?days=45');
      expect(badDays.status).toBe(400);
    });
  });
});
