// backend/tests/integration/multiBankRecoverySuite.test.js
const crypto = require('crypto');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { EJSON } = require('bson');

const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');
const app = require('../../server');
const User = require('../../models/User');
const BankAccount = require('../../models/BankAccount');
const Expenditure = require('../../models/Expenditure');
const RateLimitEntry = require('../../models/RateLimitEntry');
const { computeCanonicalNetWorth } = require('../../services/netWorthService');
const { getCashFlowRunway } = require('../../services/cashFlowRunwayService');
const {
  setMultiBankEnabled,
  invalidateFeatureFlagCache,
} = require('../../services/bankAccountService');
const { commitStatementImport } = require('../../services/statementImportService');
const {
  migrateUserMultiBankAccounts,
  verifyUserPerBucketParity,
} = require('../../migrations/migrateMultiBankAccounts');
const { MongooseRateLimitStore } = require('../../utils/mongooseRateLimitStore');
const { buildEjsonBackup } = require('../../utils/backupExporter');
const { importBackupBuffer } = require('../../utils/backupImporter');

jest.setTimeout(90000);

const signToken = (user) =>
  jwt.sign(
    { user: { id: user._id.toString(), username: user.username, role: user.role } },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );

const createUserWithToken = async (username, role = 'manager') => {
  const user = await User.create({
    username,
    email: `${username}@test.local`,
    password: 'hashed_password_placeholder',
    role,
  });
  return { user, token: signToken(user) };
};

const computeCollectionIdChecksum = async (model) => {
  const docs = await model
    .find({})
    .select('_id transactionValueInPiastres runningBalancesInPiastres')
    .sort({ _id: 1 })
    .lean();
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(docs))
    .digest('hex');
};

describe('Audit v3 Phase 3b (W3b) — Flag-Gated Read Paths, Maintenance Write-Freeze & 8-Point Recovery Verification', () => {
  const originalMaintenance = process.env.MAINTENANCE_READ_ONLY;
  const originalCronSecret = process.env.CRON_SECRET;

  beforeAll(async () => {
    await connect();
    process.env.CRON_SECRET = 'test-cron-secret-w3b';
  });

  afterEach(async () => {
    if (originalMaintenance === undefined) {
      delete process.env.MAINTENANCE_READ_ONLY;
    } else {
      process.env.MAINTENANCE_READ_ONLY = originalMaintenance;
    }
    invalidateFeatureFlagCache();
    await clearDatabase();
  });

  afterAll(async () => {
    if (originalCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
    await closeDatabase();
  });

  // =========================================================================
  // T6c-W3b (R6b-1): Flag-Gated Liquid Balance Reads (0-piastre diff)
  // =========================================================================
  test('T6c-W3b [R6b-1]: netWorthService & cashFlowRunwayService match to 0 piastres across flag=false and flag=true and roll back immediately', async () => {
    const { user: admin } = await createUserWithToken('admin_w3b', 'admin');
    const { user: owner, token } = await createUserWithToken('owner_w3b', 'manager');

    // Create 4 accounts across all 4 types (Bank, Cash, Prepaid, EWallet)
    const cib = (
      await request(app)
        .post('/api/bank-accounts')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'CIB Checking', accountType: 'Bank', last4: '1001', isDefault: true })
    ).body.data;
    const nbe = (
      await request(app)
        .post('/api/bank-accounts')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'NBE Savings', accountType: 'Bank', last4: '1002' })
    ).body.data;
    const cash = (
      await request(app)
        .post('/api/bank-accounts')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Cash Wallet', accountType: 'Cash', isDefault: true })
    ).body.data;
    const vfc = (
      await request(app)
        .post('/api/bank-accounts')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Vodafone Cash', accountType: 'EWallet', isDefault: true })
    ).body.data;

    // Seed salary deposit + CIB -> NBE Bank-to-Bank transfer + Cash & EWallet deposits
    await request(app)
      .post('/api/expenditures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        date: '2026-08-01T12:00:00.000Z',
        transactionValue: 30000,
        transactionType: 'T',
        paymentMethod: 'Bank',
        bankAccountId: cib._id,
        categories: ['Salary & Income'],
      });
    await request(app)
      .post('/api/expenditures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        date: '2026-08-02T12:00:00.000Z',
        transactionValue: 10000,
        transactionType: 'na',
        paymentMethod: 'Bank',
        fromAccount: 'Bank',
        toAccount: 'Bank',
        bankAccountId: cib._id,
        toBankAccountId: nbe._id,
        categories: ['Transfer'],
      });
    await request(app)
      .post('/api/expenditures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        date: '2026-08-03T12:00:00.000Z',
        transactionValue: 1500,
        transactionType: 'T',
        paymentMethod: 'Cash',
        bankAccountId: cash._id,
        categories: ['Other'],
      });
    await request(app)
      .post('/api/expenditures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        date: '2026-08-04T12:00:00.000Z',
        transactionValue: 2500,
        transactionType: 'T',
        paymentMethod: 'Prepaid',
        bankAccountId: vfc._id,
        categories: ['Other'],
      });

    // Flag = false (legacy read)
    const legacyNw = await computeCanonicalNetWorth(owner._id);
    const legacyRunway = await getCashFlowRunway(owner._id, 30);
    expect(legacyNw.liquidAccountsSource).toBe('legacy_expenditure');
    expect(legacyRunway.liquidAccountsSource).toBe('legacy_expenditure');

    // Enable flag for owner
    await setMultiBankEnabled({ targetUserId: owner._id, enabled: true, actorUserId: admin._id });

    // Flag = true (BankAccount read) -> exact 0-piastre difference
    const multiNw = await computeCanonicalNetWorth(owner._id);
    const multiRunway = await getCashFlowRunway(owner._id, 30);
    expect(multiNw.liquidAccountsSource).toBe('bank_accounts');
    expect(Array.isArray(multiNw.liquidAccountsBreakdown)).toBe(true);
    expect(multiNw.liquidAccountsBreakdown).toHaveLength(4);
    expect(multiNw.netWorthInPiastres).toBe(legacyNw.netWorthInPiastres);
    expect(multiNw.totalLiquidAssets).toBe(legacyNw.totalLiquidAssets);
    expect(multiRunway.liquidAccountsSource).toBe('bank_accounts');
    expect(multiRunway.startingLiquidCashInPiastres).toBe(legacyRunway.startingLiquidCashInPiastres);

    // Roll back flag to false -> immediately returns to legacy_expenditure
    await setMultiBankEnabled({ targetUserId: owner._id, enabled: false, actorUserId: admin._id });
    const rolledBackNw = await computeCanonicalNetWorth(owner._id);
    expect(rolledBackNw.liquidAccountsSource).toBe('legacy_expenditure');
    expect(rolledBackNw.netWorthInPiastres).toBe(legacyNw.netWorthInPiastres);
  });

  // =========================================================================
  // T6b-Freeze (R6b-2, MAJOR-1, MAJOR-2): MAINTENANCE_READ_ONLY=true blocks
  // every HTTP/auth/rate-limiter/cron/import/script write path (0 DB writes)
  // =========================================================================
  test('T6b-Freeze [R6b-2]: MAINTENANCE_READ_ONLY=true blocks HTTP mutations, auth login/refresh, rate-limiter DB writes, cron jobs, imports, and scripts with 0 DB mutations', async () => {
    const { user, token } = await createUserWithToken('freeze_user_w3b', 'manager');

    // Baseline counts before freeze
    const preExpCount = await Expenditure.countDocuments({});
    const preAccCount = await BankAccount.countDocuments({});
    const preRlCount = await RateLimitEntry.countDocuments({});

    process.env.MAINTENANCE_READ_ONLY = 'true';

    // 1. Read-only GET /api/health and authenticated GET /api/bank-accounts still succeed (200)
    const healthRes = await request(app).get('/api/health');
    expect(healthRes.status).toBe(200);

    const listRes = await request(app)
      .get('/api/bank-accounts')
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);

    // 2. All mutating HTTP routes (including /api/auth/login & /api/auth/refresh) return 503
    const postExp = await request(app)
      .post('/api/expenditures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        date: '2026-09-01T12:00:00.000Z',
        transactionValue: 100,
        transactionType: 'W',
        paymentMethod: 'Bank',
        categories: ['Other'],
      });
    expect(postExp.status).toBe(503);
    expect(postExp.body.code).toBe('MAINTENANCE_READ_ONLY');

    const postAcc = await request(app)
      .post('/api/bank-accounts')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Blocked Acc', accountType: 'Bank', last4: '1003' });
    expect(postAcc.status).toBe(503);

    const postLogin = await request(app)
      .post('/api/auth/login')
      .send({ username: 'freeze_user_w3b', password: 'any' });
    expect(postLogin.status).toBe(503);

    const postRefresh = await request(app).post('/api/auth/refresh');
    expect(postRefresh.status).toBe(503);

    // 3. Both Vercel cron jobs return 503 during freeze
    const cron1 = await request(app)
      .get('/api/jobs/daily-maintenance')
      .set('x-cron-secret', 'test-cron-secret-w3b');
    expect(cron1.status).toBe(503);

    const cron2 = await request(app)
      .get('/api/jobs/forex-revaluation')
      .set('x-cron-secret', 'test-cron-secret-w3b');
    expect(cron2.status).toBe(503);

    // 4. Direct service/script writes throw MAINTENANCE_READ_ONLY (unless allowDuringFreeze: true)
    await expect(
      commitStatementImport({
        userId: user._id,
        canModify: true,
        rows: [{ date: '2026-09-01', description: 'Blocked', transactionValue: 50, transactionType: 'W', paymentMethod: 'Bank' }],
      })
    ).rejects.toMatchObject({ statusCode: 503, code: 'MAINTENANCE_READ_ONLY' });

    await expect(
      migrateUserMultiBankAccounts({ userId: user._id, dryRun: false })
    ).rejects.toMatchObject({ statusCode: 503, code: 'MAINTENANCE_READ_ONLY' });

    // 5. MongooseRateLimitStore short-circuits without writing RateLimitEntry
    const rlStore = new MongooseRateLimitStore({ prefix: 'rl:freeze-test:' });
    const rlResult = await rlStore.increment('127.0.0.1');
    expect(rlResult.totalHits).toBe(1);

    // Assert 0 DB mutations across all checked collections
    expect(await Expenditure.countDocuments({})).toBe(preExpCount);
    expect(await BankAccount.countDocuments({})).toBe(preAccCount);
    expect(await RateLimitEntry.countDocuments({})).toBe(preRlCount);

    // Controlled cutover backfill with explicit allowDuringFreeze: true succeeds
    const controlledMig = await migrateUserMultiBankAccounts({
      userId: user._id,
      dryRun: false,
      allowDuringFreeze: true,
    });
    expect(controlledMig.parity.isBalanced).toBe(true);
  });

  // =========================================================================
  // T6b-Recovery (R6b-5): Full 8-Point Financial Recovery Verification Suite
  // =========================================================================
  test('T6b-Recovery [R6b-5]: 8-point Financial Recovery Verification Suite passes with 0-piastre drift & measured RTO <= 30 min', async () => {
    const { user: admin } = await createUserWithToken('admin_recovery', 'admin');
    const { user: owner, token } = await createUserWithToken('owner_recovery', 'manager');

    // Seed representative multi-account ledger
    const cib = (
      await request(app)
        .post('/api/bank-accounts')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'CIB Main', accountType: 'Bank', last4: '2001', isDefault: true })
    ).body.data;
    const nbe = (
      await request(app)
        .post('/api/bank-accounts')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'NBE Reserve', accountType: 'Bank', last4: '2002' })
    ).body.data;

    await request(app)
      .post('/api/expenditures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        date: '2026-10-01T12:00:00.000Z',
        transactionValue: 50000,
        transactionType: 'T',
        paymentMethod: 'Bank',
        bankAccountId: cib._id,
        categories: ['Salary & Income'],
      });
    await request(app)
      .post('/api/expenditures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        date: '2026-10-02T12:00:00.000Z',
        transactionValue: 12000,
        transactionType: 'na',
        paymentMethod: 'Bank',
        fromAccount: 'Bank',
        toAccount: 'Bank',
        bankAccountId: cib._id,
        toBankAccountId: nbe._id,
        categories: ['Transfer'],
      });

    await setMultiBankEnabled({ targetUserId: owner._id, enabled: true, actorUserId: admin._id });

    // Capture pre-backup ground truth
    const preExpCount = await Expenditure.countDocuments({});
    const preAccCount = await BankAccount.countDocuments({});
    const preExpChecksum = await computeCollectionIdChecksum(Expenditure);
    const preNetWorth = await computeCanonicalNetWorth(owner._id);

    // Freeze -> Backup -> Wipe -> Restore -> Measure RTO
    process.env.MAINTENANCE_READ_ONLY = 'true';
    const backupBuffer = await buildEjsonBackup();

    const rtoStart = Date.now();
    await BankAccount.deleteMany({});
    await Expenditure.deleteMany({});
    await importBackupBuffer(backupBuffer, { allowUsers: false });

    // 1. Exact collection doc counts
    expect(await Expenditure.countDocuments({})).toBe(preExpCount);
    expect(await BankAccount.countDocuments({})).toBe(preAccCount);

    // 2. Exact expenditures SHA-256 checksum
    expect(await computeCollectionIdChecksum(Expenditure)).toBe(preExpChecksum);

    // 3. Exact BankAccount balances restored
    const restoredCib = await BankAccount.findById(cib._id).lean();
    const restoredNbe = await BankAccount.findById(nbe._id).lean();
    expect(restoredCib.currentBalanceInPiastres).toBe(3800000);
    expect(restoredNbe.currentBalanceInPiastres).toBe(1200000);

    // 4. Zero orphaned bankAccountId / toBankAccountId references
    const validIds = new Set(
      (await BankAccount.find({ user: owner._id, deletedAt: null }).select('_id').lean()).map((a) =>
        String(a._id)
      )
    );
    const allExps = await Expenditure.find({ user: owner._id, deletedAt: null }).lean();
    for (const exp of allExps) {
      if (exp.bankAccountId) expect(validIds.has(String(exp.bankAccountId))).toBe(true);
      if (exp.toBankAccountId) expect(validIds.has(String(exp.toBankAccountId))).toBe(true);
    }

    // 5. Exact 0-piastre per-bucket parity
    const parity = await verifyUserPerBucketParity(owner._id);
    expect(parity.isBalanced).toBe(true);

    // 6. Canonical Net Worth matches pre-backup baseline to exact piastre
    const postNetWorth = await computeCanonicalNetWorth(owner._id);
    expect(postNetWorth.netWorthInPiastres).toBe(preNetWorth.netWorthInPiastres);

    // 7. Pre-Phase-3 EJSON round-trip compatibility (no bankaccounts key)
    const parsed = EJSON.parse(backupBuffer.toString('utf-8'));
    delete parsed.data.bankaccounts;
    await importBackupBuffer(Buffer.from(EJSON.stringify(parsed), 'utf-8'), { allowUsers: false });
    expect((await verifyUserPerBucketParity(owner._id)).isBalanced).toBe(true);

    // Restore post-Phase-3 backup again for smoke checks
    await importBackupBuffer(backupBuffer, { allowUsers: false });

    // 8. /api/health + authenticated /api/dashboard/summary smoke checks succeed
    const healthRes = await request(app).get('/api/health');
    expect(healthRes.status).toBe(200);
    const dashRes = await request(app)
      .get('/api/dashboard/summary')
      .set('Authorization', `Bearer ${token}`);
    expect(dashRes.status).toBe(200);

    const rtoMs = Date.now() - rtoStart;
    expect(rtoMs).toBeLessThan(30 * 60 * 1000); // Measured RTO <= 30 min gate
  });
});
