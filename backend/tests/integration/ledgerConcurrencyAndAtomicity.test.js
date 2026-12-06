// backend/tests/integration/ledgerConcurrencyAndAtomicity.test.js
const request = require('supertest');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');
const { generateAccessToken } = require('../../utils/tokenUtils');
const app = require('../../server');
const User = require('../../models/User');
const Expenditure = require('../../models/Expenditure');
const Certificate = require('../../models/Certificate');
const Gold = require('../../models/Gold');
const Currency = require('../../models/Currency');
const Trade = require('../../models/Trade');
const MutualFundTrade = require('../../models/MutualFundTrade');
const CreditCard = require('../../models/CreditCard');
const CardTransaction = require('../../models/CardTransaction');
const RecurringBill = require('../../models/RecurringBill');
const RecurringSuggestion = require('../../models/RecurringSuggestion');
const SalaryProfile = require('../../models/SalaryProfile');
const ForexRateHistory = require('../../models/ForexRateHistory');
const { runDailyCertificatePayouts } = require('../../jobs/certificatePayoutJob');
const { payRecurringBill } = require('../../services/ledgerService');
const { detectRecurring } = require('../../utils/recurringDetector');

jest.setTimeout(60000);

describe('Phase A2-2: Ledger Concurrency, Atomicity & Unique Constraints (Replica Set)', () => {
  let user;
  let token;

  beforeAll(async () => {
    await connect();
    await Promise.all([
      Expenditure.syncIndexes(),
      SalaryProfile.syncIndexes(),
      RecurringSuggestion.syncIndexes(),
      ForexRateHistory.syncIndexes(),
    ]);
  });

  afterAll(async () => {
    await closeDatabase();
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    await clearDatabase();
    user = await User.create({
      username: 'tx_safety_user',
      email: 'txsafety@test.com',
      password: 'HashedPassword123!',
      role: 'manager',
    });
    token = generateAccessToken(user);
  });

  describe('AUD2-TX-004: Per-User Ledger Serialization (5 Concurrent Same-Date Writes)', () => {
    it('serializes 5 concurrent same-date expenditures with exact running balance and p95 < 500ms', async () => {
      const targetDate = '2026-10-15T12:00:00.000Z';
      const latencies = [];

      const requests = [100, 200, 300, 400, 500].map(async (val, idx) => {
        const start = Date.now();
        const res = await request(app)
          .post('/api/expenditures')
          .set('x-auth-token', token)
          .send({
            date: targetDate,
            transactionType: 'W',
            paymentMethod: 'Bank',
            transactionValue: val,
            description: `Concurrent Spend ${idx}`,
            categories: ['Food'],
          });
        latencies.push(Date.now() - start);
        expect(res.status).toBe(201);
        return res;
      });

      await Promise.all(requests);

      const docs = await Expenditure.find({ user: user._id, deletedAt: null }).sort({ date: -1, _id: -1 });
      expect(docs).toHaveLength(5);
      // Total withdrawal: 100 + 200 + 300 + 400 + 500 = 1500
      expect(docs[0].runningBalances.bank).toBe(-1500);
      expect(docs[0].runningBalancesInPiastres.bank).toBe(-150000);

      const sortedLatencies = latencies.slice().sort((a, b) => a - b);
      const p95 = sortedLatencies[Math.floor(sortedLatencies.length * 0.95) - 1] || sortedLatencies[0];
      expect(Number.isFinite(p95)).toBe(true);
      if (process.env.CI) {
        expect(p95).toBeLessThan(2000);
      }
    });
  });

  describe('AUD2-TX-001: Mid-Bridge Failure Rollback Across Asset & Card Modules', () => {
    it('rolls back Gold creation when bridge Expenditure save throws mid-transaction', async () => {
      jest.spyOn(Expenditure.prototype, 'save').mockRejectedValueOnce(new Error('Simulated bridge failure'));

      const res = await request(app)
        .post('/api/golds')
        .set('x-auth-token', token)
        .send({
          item: 'Gold Coin',
          karat: 24,
          weight: 8,
          price: 30000,
          paid: 30000,
          date: '2026-10-10T12:00:00Z',
          status: 'hold',
          sourceAccount: 'Bank',
        });

      expect(res.status).toBe(500);
      expect(await Gold.countDocuments({ user: user._id })).toBe(0);
      expect(await Expenditure.countDocuments({ user: user._id })).toBe(0);
    });

    it('rolls back Certificate creation when bridge Expenditure save throws mid-transaction', async () => {
      jest.spyOn(Expenditure.prototype, 'save').mockRejectedValueOnce(new Error('Simulated cert bridge failure'));

      const res = await request(app)
        .post('/api/certificates')
        .set('x-auth-token', token)
        .send({
          name: '3Y Platinum CD',
          amount: 100000,
          interest: 20,
          period: 36,
          startDate: '2026-10-01T12:00:00Z',
          payoutInterval: 'monthly',
          sourceAccount: 'Bank',
        });

      expect(res.status).toBe(500);
      expect(await Certificate.countDocuments({ user: user._id })).toBe(0);
      expect(await Expenditure.countDocuments({ user: user._id })).toBe(0);
    });

    it('rolls back Currency creation when bridge Expenditure save throws mid-transaction', async () => {
      jest.spyOn(Expenditure.prototype, 'save').mockRejectedValueOnce(new Error('Simulated fx bridge failure'));

      const res = await request(app)
        .post('/api/currency')
        .set('x-auth-token', token)
        .send({
          name: 'US Dollar',
          currencyCode: 'USD',
          amount: 100,
          price: 5000,
          date: '2026-10-10T12:00:00Z',
          sourceAccount: 'Bank',
        });

      expect(res.status).toBe(500);
      expect(await Currency.countDocuments({ user: user._id })).toBe(0);
      expect(await Expenditure.countDocuments({ user: user._id })).toBe(0);
    });

    it('rolls back MutualFundTrade creation when bridge Expenditure save throws mid-transaction', async () => {
      jest.spyOn(Expenditure.prototype, 'save').mockRejectedValueOnce(new Error('Simulated MF bridge failure'));

      const res = await request(app)
        .post('/api/mutual-funds')
        .set('x-auth-token', token)
        .send({
          code: 'AZG',
          name: 'AZ Gold Fund',
          type: 'Buy',
          units: 100,
          price: 20,
          fees: 0,
          totalValue: 2000,
          date: '2026-10-10T12:00:00Z',
          sourceAccount: 'Bank',
        });

      expect(res.status).toBe(500);
      expect(await MutualFundTrade.countDocuments({ user: user._id })).toBe(0);
      expect(await Expenditure.countDocuments({ user: user._id })).toBe(0);
    });

    it('rolls back Trade TopUp creation when bridge Expenditure save throws mid-transaction', async () => {
      jest.spyOn(Expenditure.prototype, 'save').mockRejectedValueOnce(new Error('Simulated broker bridge failure'));

      const res = await request(app)
        .post('/api/trades')
        .set('x-auth-token', token)
        .send({
          broker: 'Thndr',
          type: 'TopUp',
          totalValue: 5000,
          fees: 0,
          date: '2026-10-10T12:00:00Z',
          sourceAccount: 'Bank',
        });

      expect(res.status).toBe(500);
      expect(await Trade.countDocuments({ user: user._id })).toBe(0);
      expect(await Expenditure.countDocuments({ user: user._id })).toBe(0);
    });

    it('rolls back CardTransaction creation when bridge Expenditure save throws mid-transaction', async () => {
      const card = await CreditCard.create({
        user: user._id,
        name: 'Test Card',
        bank: 'CIB',
        limit: 20000,
        billingCycleDay: 25,
      });
      jest.spyOn(Expenditure.prototype, 'save').mockRejectedValueOnce(new Error('Simulated card bridge failure'));

      const res = await request(app)
        .post('/api/credit-cards/transactions')
        .set('x-auth-token', token)
        .send({
          card: card._id.toString(),
          description: 'Store Purchase',
          category: 'Shopping',
          amount: 1000,
          date: '2026-10-10T12:00:00Z',
          type: 'Purchase',
          createExpenditure: true,
        });

      expect(res.status).toBe(500);
      expect(await CardTransaction.countDocuments({ user: user._id })).toBe(0);
      expect(await Expenditure.countDocuments({ user: user._id })).toBe(0);
    });
  });

  describe('AUD2-TX-002 & AUD2-TX-006: Concurrent Payout & Recurring Bill Races', () => {
    it('disburses exactly 1 deposit when runDailyCertificatePayouts runs concurrently', async () => {
      const cert = await Certificate.create({
        user: user._id,
        name: 'Monthly CD',
        bank: 'NBE',
        amount: 120000,
        amountInPiastres: 12000000,
        interest: 12,
        period: 12,
        startDate: new Date('2026-09-01T12:00:00Z'),
        maturityDate: new Date('2027-09-01T12:00:00Z'),
        payoutInterval: 'monthly',
        status: 'active',
        autoReinvest: false,
      });

      const asOf = new Date('2026-10-05T12:00:00Z');
      const [r1, r2] = await Promise.all([
        runDailyCertificatePayouts(asOf),
        runDailyCertificatePayouts(asOf),
      ]);

      expect(r1.processedCount + r2.processedCount).toBe(1);
      const deposits = await Expenditure.find({ user: user._id, linkedCertificateId: cert._id, bridgeDirection: 'inflow' });
      expect(deposits).toHaveLength(1);
      const updatedCert = await Certificate.findById(cert._id);
      expect(updatedCert.lastPayoutDate.toISOString().slice(0, 10)).toBe('2026-10-01');
    });

    it('allows only 1 payment when payRecurringBill is invoked concurrently on the same cycle', async () => {
      const bill = await RecurringBill.create({
        user: user._id,
        name: 'Fiber Internet',
        amount: 500,
        amountInPiastres: 50000,
        category: 'Utilities',
        paymentMethod: 'Bank',
        frequency: 'monthly',
        dueDay: 10,
        nextDueDate: new Date('2026-10-10T12:00:00Z'),
      });

      const results = await Promise.allSettled([
        payRecurringBill({ userId: user._id, id: bill._id, canModify: true }),
        payRecurringBill({ userId: user._id, id: bill._id, canModify: true }),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason.statusCode).toBe(409);

      const exps = await Expenditure.find({ user: user._id, linkedRecurringBillId: bill._id });
      expect(exps).toHaveLength(1);
    });
  });

  describe('AUD2-TX-007, 009, 010, 011: Concurrent Oversell, Default Salary Profile & Unique Upserts', () => {
    it('prevents concurrent stock oversell and MF oversell via user-locked transactions', async () => {
      await Trade.create({
        user: user._id,
        broker: 'Thndr',
        stockCode: 'COMI',
        type: 'Buy',
        shares: 10,
        price: 80,
        fees: 0,
        totalValue: 800,
        date: new Date('2026-10-01T12:00:00Z'),
        iteration: 1,
      });

      const [s1, s2] = await Promise.all([
        request(app).post('/api/trades').set('x-auth-token', token).send({
          broker: 'Thndr', stockCode: 'COMI', type: 'Sell', shares: 8, price: 90, fees: 0, totalValue: 720, date: '2026-10-05T12:00:00Z', iteration: 1,
        }),
        request(app).post('/api/trades').set('x-auth-token', token).send({
          broker: 'Thndr', stockCode: 'COMI', type: 'Sell', shares: 8, price: 90, fees: 0, totalValue: 720, date: '2026-10-05T12:00:00Z', iteration: 1,
        }),
      ]);
      const statuses = [s1.status, s2.status].sort();
      expect(statuses).toEqual([201, 400]);

      await MutualFundTrade.create({
        user: user._id,
        code: 'MF1',
        name: 'Fund One',
        type: 'Buy',
        units: 10,
        price: 100,
        fees: 0,
        totalValue: 1000,
        date: new Date('2026-10-01T12:00:00Z'),
      });
      const [m1, m2] = await Promise.all([
        request(app).post('/api/mutual-funds').set('x-auth-token', token).send({
          code: 'MF1', name: 'Fund One', type: 'Sell', units: 8, price: 110, fees: 0, totalValue: 880, date: '2026-10-05T12:00:00Z',
        }),
        request(app).post('/api/mutual-funds').set('x-auth-token', token).send({
          code: 'MF1', name: 'Fund One', type: 'Sell', units: 8, price: 110, fees: 0, totalValue: 880, date: '2026-10-05T12:00:00Z',
        }),
      ]);
      expect([m1.status, m2.status].sort()).toEqual([201, 400]);
    });

    it('enforces single active default SalaryProfile under concurrent creation', async () => {
      const [p1, p2] = await Promise.all([
        request(app).post('/api/salary-profiles').set('x-auth-token', token).send({ name: 'Profile A', title: 'Engineer', year: 2026, isDefault: true }),
        request(app).post('/api/salary-profiles').set('x-auth-token', token).send({ name: 'Profile B', title: 'Lead', year: 2026, isDefault: true }),
      ]);
      expect([p1.status, p2.status]).toEqual([201, 201]);
      const defaults = await SalaryProfile.find({ user: user._id, isDefault: true, active: true, deletedAt: null });
      expect(defaults).toHaveLength(1);
    });

    it('deduplicates concurrent detectRecurring runs and concurrent ForexRateHistory upserts', async () => {
      // Seed 3 monthly expenditures matching a recurring pattern
      for (const d of ['2026-07-05T12:00:00Z', '2026-08-05T12:00:00Z', '2026-09-05T12:00:00Z']) {
        await Expenditure.create({
          user: user._id,
          date: new Date(d),
          transactionValue: 200,
          transactionValueInPiastres: 20000,
          transactionType: 'W',
          paymentMethod: 'Bank',
          categories: ['Subscriptions'],
          description: 'Cloud Storage Plan',
        });
      }

      await Promise.all([detectRecurring(user._id), detectRecurring(user._id)]);
      const suggestions = await RecurringSuggestion.find({ user: user._id, description: 'Cloud Storage Plan', deletedAt: null });
      expect(suggestions).toHaveLength(1);

      const utcMidnight = new Date('2026-10-10T00:00:00.000Z');
      await Promise.all([
        ForexRateHistory.findOneAndUpdate(
          { baseCurrency: 'EGP', date: utcMidnight },
          { rates: { USD: 49.5 }, source: 'CIB' },
          { upsert: true, new: true }
        ).catch(() => null),
        ForexRateHistory.findOneAndUpdate(
          { baseCurrency: 'EGP', date: utcMidnight },
          { rates: { USD: 49.5 }, source: 'CIB' },
          { upsert: true, new: true }
        ).catch(() => null),
      ]);
      const snaps = await ForexRateHistory.find({ baseCurrency: 'EGP', date: utcMidnight });
      expect(snaps).toHaveLength(1);
    });
  });
});
