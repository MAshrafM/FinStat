// backend/tests/integration/serviceTransactionRollback.test.js
const { connect, closeDatabase, clearDatabase } = require('../helpers/testDbReplSet');
const User = require('../../models/User');
const Paycheck = require('../../models/Paycheck');
const Trade = require('../../models/Trade');
const Expenditure = require('../../models/Expenditure');
const Certificate = require('../../models/Certificate');
const payrollService = require('../../services/payrollService');
const tradeExecutionService = require('../../services/tradeExecutionService');
const { disburseCertificatePayout } = require('../../jobs/certificatePayoutJob');

describe('Phase A2-6b [AUD2-QA-005]: Mid-Transaction Rollback & Concurrent Payout Race Tests', () => {
  jest.setTimeout(60000);

  let user;

  beforeAll(async () => {
    await connect();
    await Promise.all([
      User.createIndexes(),
      Paycheck.createIndexes(),
      Trade.createIndexes(),
      Expenditure.createIndexes(),
      Certificate.createIndexes(),
    ]);
  });

  beforeEach(async () => {
    await clearDatabase();
    user = await User.create({
      username: 'tx_rollback_user',
      email: 'txrollback@finstat.test',
      password: 'hashed_password_123',
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  test('T3a: payrollService.createPaycheck rolls back both Paycheck and linked Bank Expenditure on mid-tx failure', async () => {
    await expect(
      payrollService.createPaycheck({
        userId: user._id,
        canModify: true,
        data: {
          period: '2026-07',
          payDate: '2026-07-25T12:00:00.000Z',
          grossSalary: 20000,
          netPay: 17000,
          taxDeduction: 2000,
          insuranceDeduction: 1000,
          targetAccount: 'Bank',
        },
        onBeforeCommit: async () => {
          throw new Error('Simulated mid-transaction crash after paycheck + expenditure save');
        },
      })
    ).rejects.toThrow('Simulated mid-transaction crash');

    expect(await Paycheck.countDocuments({ user: user._id })).toBe(0);
    expect(await Expenditure.countDocuments({ user: user._id })).toBe(0);
  });

  test('T3b: tradeExecutionService.createTrade rolls back both Trade and linked Expenditure on mid-tx failure', async () => {
    await expect(
      tradeExecutionService.createTrade({
        userId: user._id,
        canModify: true,
        data: {
          date: '2026-07-20T12:00:00.000Z',
          broker: 'Thndr',
          stockCode: 'COMI.CA',
          type: 'TopUp',
          shares: 0,
          price: 0,
          totalValue: 10000,
          fees: 0,
          sourceAccount: 'Bank',
        },
        onBeforeCommit: async () => {
          throw new Error('Simulated mid-transaction crash after trade + bridge save');
        },
      })
    ).rejects.toThrow('Simulated mid-transaction crash');

    expect(await Trade.countDocuments({ user: user._id })).toBe(0);
    expect(await Expenditure.countDocuments({ user: user._id })).toBe(0);
  });

  test('T3c: concurrent Promise.all disburseCertificatePayout creates exactly 1 Expenditure without double-crediting', async () => {
    const cert = await Certificate.create({
      user: user._id,
      name: 'Concurrent Payout CD',
      amount: 120000,
      interest: 12,
      period: 12,
      payoutInterval: 'monthly',
      startDate: new Date('2026-05-15T00:00:00.000Z'),
      maturityDate: new Date('2027-05-15T00:00:00.000Z'),
      status: 'active',
      autoReinvest: false,
    });

    const payoutDate = new Date('2026-06-15T00:00:00.000Z');
    const [r1, r2] = await Promise.allSettled([
      disburseCertificatePayout(cert, { payoutDate }),
      disburseCertificatePayout(cert, { payoutDate }),
    ]);

    const fulfilledNonSkipped = [r1, r2].filter(
      (r) => r.status === 'fulfilled' && r.value && !r.value.skipped
    );
    expect(fulfilledNonSkipped).toHaveLength(1);

    const payoutExps = await Expenditure.find({
      user: user._id,
      linkedCertificateId: cert._id,
      deletedAt: null,
    });
    expect(payoutExps).toHaveLength(1);
    expect(payoutExps[0].transactionValue).toBe(1200);
  });
});
