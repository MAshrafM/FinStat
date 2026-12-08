// backend/tests/integration/indexPrepAndSync.test.js
const request = require('supertest');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');
const { generateAccessToken } = require('../../utils/tokenUtils');
const app = require('../../server');
const User = require('../../models/User');
const Certificate = require('../../models/Certificate');
const Expenditure = require('../../models/Expenditure');
const Trade = require('../../models/Trade');
const Gold = require('../../models/Gold');
const Currency = require('../../models/Currency');
const MutualFundTrade = require('../../models/MutualFundTrade');
const RealEstate = require('../../models/RealEstate');
const CardTransaction = require('../../models/CardTransaction');
const CardPayment = require('../../models/CardPayment');
const Paycheck = require('../../models/Paycheck');
const LoginAudit = require('../../models/LoginAudit');
const ForexRateHistory = require('../../models/ForexRateHistory');
const RebalancingTarget = require('../../models/RebalancingTarget');
const Budget = require('../../models/Budget');
const { syncAllIndexes, dedupeActiveRebalancingTargets } = require('../../scripts/syncIndexes');

jest.setTimeout(120000);

describe('Phase A2-4a: Additive Indexes, syncIndexes & Atomic RebalancingTarget Integration Tests', () => {
  beforeAll(async () => {
    await connect();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
  });

  it('syncAllIndexes creates all A2-4a additive, TTL, and partial-unique indexes (including Budget autoIndex:false)', async () => {
    const drySummary = await syncAllIndexes({ dryRun: true });
    expect(drySummary.dryRun).toBe(true);
    expect(drySummary.modelCount).toBeGreaterThanOrEqual(15);

    const targetModels = [
      Certificate,
      Expenditure,
      Trade,
      Gold,
      Currency,
      MutualFundTrade,
      RealEstate,
      CardTransaction,
      CardPayment,
      Paycheck,
      LoginAudit,
      ForexRateHistory,
      RebalancingTarget,
      Budget,
    ];
    const summary = await syncAllIndexes({ dryRun: false, models: targetModels });
    expect(summary.dryRun).toBe(false);
    expect(summary.results).toHaveLength(targetModels.length);
    expect(summary.results.every((r) => r.status === 'created')).toBe(true);

    const hasIndex = async (Model, expectedKey, extraCheck = null) => {
      const indexes = await Model.collection.indexes();
      return indexes.some((idx) => {
        const keyMatch = JSON.stringify(idx.key) === JSON.stringify(expectedKey);
        return keyMatch && (extraCheck ? extraCheck(idx) : true);
      });
    };

    // AUD2-DB-006: Certificate
    expect(await hasIndex(Certificate, { user: 1, deletedAt: 1, startDate: -1 })).toBe(true);
    expect(await hasIndex(Certificate, { status: 1, deletedAt: 1, autoReinvest: 1 })).toBe(true);

    // AUD2-DB-007: Core financial compound indexes
    expect(await hasIndex(Expenditure, { user: 1, deletedAt: 1, date: -1, _id: -1 })).toBe(true);
    expect(await hasIndex(Trade, { user: 1, deletedAt: 1, date: -1 })).toBe(true);
    expect(await hasIndex(Gold, { user: 1, deletedAt: 1, date: -1 })).toBe(true);
    expect(await hasIndex(Currency, { user: 1, deletedAt: 1, date: -1 })).toBe(true);
    expect(await hasIndex(MutualFundTrade, { user: 1, deletedAt: 1, date: -1 })).toBe(true);
    expect(await hasIndex(RealEstate, { user: 1, deletedAt: 1, purchaseDate: -1 })).toBe(true);
    expect(await hasIndex(CardTransaction, { user: 1, deletedAt: 1, date: -1 })).toBe(true);
    expect(await hasIndex(CardTransaction, { user: 1, card: 1, deletedAt: 1, date: -1 })).toBe(true);
    expect(await hasIndex(CardPayment, { user: 1, deletedAt: 1, date: -1 })).toBe(true);
    expect(await hasIndex(CardPayment, { user: 1, card: 1, deletedAt: 1, date: -1 })).toBe(true);
    expect(await hasIndex(Paycheck, { user: 1, deletedAt: 1, payDate: -1 })).toBe(true);

    // AUD2-DB-016: LoginAudit 90d TTL & ForexRateHistory unique
    expect(await hasIndex(LoginAudit, { timestamp: 1 }, (idx) => idx.expireAfterSeconds === 7776000)).toBe(true);
    expect(await hasIndex(ForexRateHistory, { baseCurrency: 1, date: -1 }, (idx) => idx.unique === true)).toBe(true);

    // AUD2-DB-017: RebalancingTarget partial unique active target
    expect(
      await hasIndex(
        RebalancingTarget,
        { user: 1 },
        (idx) => idx.unique === true && idx.partialFilterExpression?.isActive === true
      )
    ).toBe(true);

    // AUD2-DB-015: Budget unique partial index built despite autoIndex: false
    expect(
      await hasIndex(
        Budget,
        { user: 1, category: 1, period: 1, year: 1, month: 1, quarter: 1 },
        (idx) => idx.unique === true && idx.partialFilterExpression?.deletedAt === null
      )
    ).toBe(true);
  });

  it('dedupeActiveRebalancingTargets deactivates older duplicate active targets before index build', async () => {
    const user = await User.create({
      username: 'rebal_dedupe_user',
      email: 'rebal_dedupe@test.com',
      password: 'HashedPassword123!',
      role: 'manager',
    });

    // Drop unique index temporarily to simulate legacy pre-A2-4a duplicate data
    await RebalancingTarget.collection.dropIndex('unique_active_rebalancing_target').catch(() => {});

    const older = await RebalancingTarget.collection.insertOne({
      user: user._id,
      name: 'Older',
      isActive: true,
      targets: [{ assetType: 'stocks', percentage: 100 }],
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    });
    const newer = await RebalancingTarget.collection.insertOne({
      user: user._id,
      name: 'Newer',
      isActive: true,
      targets: [{ assetType: 'gold', percentage: 100 }],
      updatedAt: new Date('2026-06-01T00:00:00Z'),
    });

    const dry = await dedupeActiveRebalancingTargets({ dryRun: true });
    expect(dry).toEqual({ duplicateUsers: 1, deactivatedCount: 1 });

    const applied = await dedupeActiveRebalancingTargets({ dryRun: false });
    expect(applied).toEqual({ duplicateUsers: 1, deactivatedCount: 1 });

    const olderDoc = await RebalancingTarget.findById(older.insertedId);
    const newerDoc = await RebalancingTarget.findById(newer.insertedId);
    expect(olderDoc.isActive).toBe(false);
    expect(newerDoc.isActive).toBe(true);

    await RebalancingTarget.createIndexes();
  });

  it('handles concurrent PUT /api/portfolio/rebalancing/target with exactly 1 active document', async () => {
    await RebalancingTarget.createIndexes();
    const user = await User.create({
      username: 'rebal_conc_user',
      email: 'rebal_conc@test.com',
      password: 'HashedPassword123!',
      role: 'manager',
    });
    const token = generateAccessToken(user);

    const payload = {
      name: 'Core Allocation',
      targets: [
        { assetType: 'stocks', percentage: 60 },
        { assetType: 'gold', percentage: 40 },
      ],
    };

    const [r1, r2] = await Promise.all([
      request(app).put('/api/portfolio/rebalancing/target').set('x-auth-token', token).send(payload),
      request(app).put('/api/portfolio/rebalancing/target').set('x-auth-token', token).send(payload),
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    const activeCount = await RebalancingTarget.countDocuments({ user: user._id, isActive: true });
    expect(activeCount).toBe(1);
  });
});
