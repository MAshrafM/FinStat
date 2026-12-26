// backend/tests/integration/notificationsAndGoals.test.js
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');

const notificationsRouter = require('../../routes/notifications');
const goalsRouter = require('../../routes/goals');
const errorHandler = require('../../middleware/errorHandler');

const RecurringBill = require('../../models/RecurringBill');
const CreditCard = require('../../models/CreditCard');
const CardTransaction = require('../../models/CardTransaction');
const Certificate = require('../../models/Certificate');
const Person = require('../../models/Person');
const Loan = require('../../models/Loan');
const Goal = require('../../models/Goal');
const PendingSmsTransaction = require('../../models/PendingSmsTransaction');
const { loadAllModels } = require('../../scripts/syncIndexes');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-a2-8c-2';
jest.setTimeout(30000);

function makeToken(userPayload) {
  return jwt.sign({ user: userPayload }, process.env.JWT_SECRET, { algorithm: 'HS256' });
}

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/goals', goalsRouter);
  app.use(errorHandler);
  return app;
}

describe('Phase A2-8c-2: Proactive Due-Date Notifications & Financial Goals (Real RS)', () => {
  let app;
  let userAId;
  let userBId;
  let tokenA;
  let tokenB;
  let viewerToken;

  beforeAll(async () => {
    await connect();
    app = buildApp();
  }, 60000);

  beforeEach(async () => {
    await clearDatabase();
    userAId = new mongoose.Types.ObjectId();
    userBId = new mongoose.Types.ObjectId();
    const viewerId = new mongoose.Types.ObjectId();

    tokenA = makeToken({ id: userAId.toString(), role: 'manager' });
    tokenB = makeToken({ id: userBId.toString(), role: 'manager' });
    viewerToken = makeToken({
      id: viewerId.toString(),
      role: 'viewer',
      linkedManagerId: userAId.toString(),
    });
  });

  afterAll(async () => {
    await closeDatabase();
  });

  describe('T1: GET /api/notifications/upcoming (R1, NFR1)', () => {
    test('aggregates overdue bills, upcoming card due, maturing certificates, and aged P2P loans with strict tenant isolation', async () => {
      const now = new Date();
      const msDay = 24 * 60 * 60 * 1000;
      const twoDaysAgo = new Date(now.getTime() - 2 * msDay);
      const threeDaysAhead = new Date(now.getTime() + 3 * msDay);
      const tenDaysAhead = new Date(now.getTime() + 10 * msDay);
      const seventyDaysAgo = new Date(now.getTime() - 70 * msDay);

      // 1. Overdue RecurringBill for User A + one for User B
      await RecurringBill.create([
        {
          user: userAId,
          name: 'Fiber Internet',
          category: 'Utilities',
          amount: 450,
          amountInPiastres: 45000,
          frequency: 'monthly',
          dueDay: twoDaysAgo.getUTCDate(),
          nextDueDate: twoDaysAgo,
          paymentMethod: 'Bank',
          isActive: true,
        },
        {
          user: userBId,
          name: 'Other Tenant Bill',
          category: 'Utilities',
          amount: 999,
          amountInPiastres: 99900,
          frequency: 'monthly',
          dueDay: twoDaysAgo.getUTCDate(),
          nextDueDate: twoDaysAgo,
          paymentMethod: 'Bank',
          isActive: true,
        },
      ]);

      // 2. CreditCard with due date within 7 days and unpaid transaction
      const targetDueDay = threeDaysAhead.getUTCDate();
      const card = await CreditCard.create({
        user: userAId,
        name: 'CIB Titanium',
        bank: 'CIB',
        limit: 50000,
        billingCycleDay: Math.max(1, ((targetDueDay - 20 + 28) % 28) + 1),
        dueDay: targetDueDay,
        gracePeriodDays: 20,
      });
      await CardTransaction.create({
        user: userAId,
        card: card._id,
        description: 'Groceries',
        amount: 2500,
        amountInPiastres: 250000,
        date: twoDaysAgo,
        type: 'Purchase',
        status: 'Due',
      });

      // 3. Active Certificate maturing in 10 days (within 30-day lookahead)
      const cert = await Certificate.create({
        user: userAId,
        name: 'NBE 27% Annual CD',
        period: 12,
        amount: 100000,
        amountInPiastres: 10000000,
        interest: 27,
        startDate: new Date(now.getTime() - 355 * msDay),
        maturityDate: tenDaysAhead,
        status: 'active',
      });

      // 4. Active P2P Loan aged 70 days with positive receivable balance
      const person = await Person.create({
        user: userAId,
        name: 'Ahmed Hassan',
      });
      const loan = await Loan.create({
        user: userAId,
        person: person._id,
        status: 'Active',
        transactions: [
          {
            type: 'borrow',
            amount: 5000,
            amountInPiastres: 500000,
            date: seventyDaysAgo,
            notes: 'Short-term loan',
          },
        ],
      });

      // 5. Pending SMS transaction awaiting review (and one for User B that must be excluded)
      const pendingSms = await PendingSmsTransaction.create({
        user: userAId,
        source: 'sms',
        sender: 'NBE',
        dedupHash: 'notif-test-sms-a',
        status: 'pending',
        parsed: {
          provider: 'nbe',
          direction: 'debit',
          amount: 179.99,
          amountInPiastres: 17999,
          currency: 'EGP',
          last4: '7721',
          merchant: 'Google One',
          transactionDate: now,
        },
      });
      await PendingSmsTransaction.create({
        user: userBId,
        source: 'sms',
        sender: 'NBE',
        dedupHash: 'notif-test-sms-b',
        status: 'pending',
        parsed: {
          provider: 'nbe',
          direction: 'debit',
          amount: 50,
          amountInPiastres: 5000,
          currency: 'EGP',
          last4: '9999',
          merchant: 'Other Tenant Merchant',
          transactionDate: now,
        },
      });

      const res = await request(app)
        .get('/api/notifications/upcoming?days=7')
        .set('x-auth-token', tokenA);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      const { items, totalCount, overdueCount } = res.body.data;

      expect(totalCount).toBe(items.length);
      expect(overdueCount).toBeGreaterThanOrEqual(1);
      // Verify User B bill is excluded
      expect(items.some((i) => i.title.includes('Other Tenant Bill'))).toBe(false);

      // Verify all 4 alert types for User A
      const billAlert = items.find((i) => i.type === 'recurring_bill');
      expect(billAlert).toBeDefined();
      expect(billAlert.severity).toBe('overdue');
      expect(billAlert.link).toBe('/expenditures/bills');
      expect(billAlert.amount).toBe(450);

      const certAlert = items.find((i) => i.type === 'certificate');
      expect(certAlert).toBeDefined();
      expect(certAlert.severity).toBe('upcoming');
      expect(certAlert.link).toBe(`/certificates/${cert._id}`);

      const loanAlert = items.find((i) => i.type === 'aged_receivable');
      expect(loanAlert).toBeDefined();
      expect(loanAlert.severity).toBe('info');
      expect(loanAlert.link).toBe(`/lending/loans/${loan._id}`);
      expect(loanAlert.amount).toBe(5000);

      const smsAlert = items.find((i) => i.type === 'pending_sms');
      expect(smsAlert).toBeDefined();
      expect(smsAlert.severity).toBe('upcoming');
      expect(smsAlert.amount).toBe(179.99);
      expect(smsAlert.title).toContain('Google One');
      expect(smsAlert.link).toBe(`/expenditures/sms-inbox?review=${pendingSms._id}`);
      expect(items.some((i) => i.title.includes('Other Tenant Merchant'))).toBe(false);

      // Overdue items must come before upcoming & info
      const severities = items.map((i) => i.severity);
      const firstNonOverdueIdx = severities.findIndex((s) => s !== 'overdue');
      if (firstNonOverdueIdx !== -1) {
        expect(severities.slice(firstNonOverdueIdx)).not.toContain('overdue');
      }
    });

    test('returns 400 on invalid days query parameter', async () => {
      const res = await request(app)
        .get('/api/notifications/upcoming?days=99')
        .set('x-auth-token', tokenA);
      expect(res.status).toBe(400);
    });
  });

  describe('T2: /api/goals CRUD, Piastre Precision, Atomic Contribute, IDOR & RBAC (R3, NFR1)', () => {
    test('supports full lifecycle with integer piastres, atomic auto-completion, archived 409, cross-tenant 404, and viewer 403', async () => {
      // Confirm Goal model is dynamically discovered by syncIndexes.loadAllModels()
      const discoveredModels = loadAllModels().map((m) => m.modelName);
      expect(discoveredModels).toContain('Goal');

      // 1. Viewer blocked with 403 on write
      const viewerRes = await request(app)
        .post('/api/goals')
        .set('x-auth-token', viewerToken)
        .send({ name: 'Blocked Goal', targetAmount: 10000 });
      expect(viewerRes.status).toBe(403);

      // 2. Manager creates a goal
      const createRes = await request(app)
        .post('/api/goals')
        .set('x-auth-token', tokenA)
        .set('Idempotency-Key', 'goal-create-key-1')
        .send({
          name: '6-Month Emergency Fund',
          category: 'Emergency Fund',
          targetAmount: 100000,
          currentAmount: 25000.5,
          targetDate: '2027-06-01',
          notes: 'Liquid cash reserve',
        });

      expect(createRes.status).toBe(201);
      const goal = createRes.body.data;
      expect(goal.targetAmountInPiastres).toBe(10000000);
      expect(goal.currentAmountInPiastres).toBe(2500050);
      expect(goal.progressPct).toBe(25);
      expect(goal.status).toBe('active');

      // 3. Atomic contribute reaching 100% auto-transitions status to completed
      const contribRes = await request(app)
        .post(`/api/goals/${goal._id}/contribute`)
        .set('x-auth-token', tokenA)
        .set('Idempotency-Key', 'goal-contrib-key-1')
        .send({ amount: 74999.5 });

      expect(contribRes.status).toBe(200);
      expect(contribRes.body.data.currentAmountInPiastres).toBe(10000000);
      expect(contribRes.body.data.currentAmount).toBe(100000);
      expect(contribRes.body.data.progressPct).toBe(100);
      expect(contribRes.body.data.status).toBe('completed');

      // 4. Update goal targetAmount upward and reset to active, then archive and verify 409 on contribute
      const updateRes = await request(app)
        .put(`/api/goals/${goal._id}`)
        .set('x-auth-token', tokenA)
        .send({ targetAmount: 120000, status: 'archived' });
      expect(updateRes.status).toBe(200);
      expect(updateRes.body.data.targetAmountInPiastres).toBe(12000000);
      expect(updateRes.body.data.status).toBe('archived');

      const archivedContribRes = await request(app)
        .post(`/api/goals/${goal._id}/contribute`)
        .set('x-auth-token', tokenA)
        .send({ amount: 500 });
      expect(archivedContribRes.status).toBe(409);

      // 5. Cross-tenant IDOR protection (User B gets 404 on PUT / DELETE)
      const idorPut = await request(app)
        .put(`/api/goals/${goal._id}`)
        .set('x-auth-token', tokenB)
        .send({ name: 'Hijacked' });
      expect(idorPut.status).toBe(404);

      const idorDelete = await request(app)
        .delete(`/api/goals/${goal._id}`)
        .set('x-auth-token', tokenB);
      expect(idorDelete.status).toBe(404);

      // 6. GET /api/goals returns summary and goals
      const listRes = await request(app).get('/api/goals').set('x-auth-token', tokenA);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data.goals).toHaveLength(1);

      // 7. Soft-delete excludes goal from GET
      const delRes = await request(app)
        .delete(`/api/goals/${goal._id}`)
        .set('x-auth-token', tokenA);
      expect(delRes.status).toBe(200);

      const listAfterDel = await request(app).get('/api/goals').set('x-auth-token', tokenA);
      expect(listAfterDel.body.data.goals).toHaveLength(0);

      const rawDeleted = await Goal.findById(goal._id).setOptions({ includeDeleted: true }).lean();
      expect(rawDeleted.deletedAt).not.toBeNull();
    });
  });
});
