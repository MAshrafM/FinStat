// backend/tests/integration/multiBankCoreAndRehearsal.test.js
const mongoose = require('mongoose');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { EJSON } = require('bson');

const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');
const app = require('../../server');
const User = require('../../models/User');
const BankAccount = require('../../models/BankAccount');
const Expenditure = require('../../models/Expenditure');
const Paycheck = require('../../models/Paycheck');
const CreditCard = require('../../models/CreditCard');
const CardPayment = require('../../models/CardPayment');
const { commitStatementImport } = require('../../services/statementImportService');
const { createExpenditureFromPaycheck } = require('../../utils/incomeBridge');
const { createExpenditureFromCardPayment } = require('../../utils/cardPaymentBridge');
const {
  isMultiBankEnabled,
  invalidateFeatureFlagCache,
} = require('../../services/bankAccountService');
const {
  migrateUserMultiBankAccounts,
  verifyUserPerBucketParity,
} = require('../../migrations/migrateMultiBankAccounts');
const { buildEjsonBackup } = require('../../utils/backupExporter');
const { importBackupBuffer } = require('../../utils/backupImporter');
const { calculateSignedDeltas } = require('../../utils/ledgerHelpers');

jest.setTimeout(90000);

const signToken = (user) =>
  jwt.sign(
    { user: { id: user._id.toString(), username: user.username, role: user.role } },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );

const createUserWithToken = async (username, role = 'manager', managedBy = null) => {
  const user = await User.create({
    username,
    email: `${username}@test.local`,
    password: 'hashed_password_placeholder',
    role,
    managedBy,
  });
  return { user, token: signToken(user) };
};

describe('Audit v3 Phase 3a (W3a) — Multi-Bank Core, Dual-Write, Migration & Mandatory Pre-Merge RS Rehearsal', () => {
  beforeAll(async () => {
    await connect();
  });

  afterEach(async () => {
    invalidateFeatureFlagCache();
    await clearDatabase();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  // =========================================================================
  // T5 (R5-1 & R5-2): Statement Import runningBalancesInPiastres + Bank->Bank
  // =========================================================================
  test('T5 [R5-1]: statementImportService persists runningBalancesInPiastres on inserted & shifted rows matching independent replay', async () => {
    const { user, token } = await createUserWithToken('r5_stmt_user', 'manager');

    // Prior row on Jan 10 (+10,000.00 Bank)
    const res1 = await request(app)
      .post('/api/expenditures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        date: '2026-01-10T12:00:00.000Z',
        transactionValue: 10000,
        transactionType: 'T',
        paymentMethod: 'Bank',
        categories: ['Salary & Income'],
        description: 'Initial deposit',
      });
    expect(res1.status).toBe(201);

    // Commit statement import with one backdated row (Jan 5) and one later row (Jan 15)
    await commitStatementImport({
      userId: user._id,
      canModify: true,
      rows: [
        {
          date: '2026-01-05',
          description: 'Early coffee',
          transactionValue: 125.5,
          transactionType: 'W',
          paymentMethod: 'Bank',
          category: 'Dining',
        },
        {
          date: '2026-01-15',
          description: 'Groceries',
          transactionValue: 874.5,
          transactionType: 'W',
          paymentMethod: 'Bank',
          category: 'Groceries',
        },
      ],
    });

    // Independent chronological integer-piastre replay
    const allRows = await Expenditure.find({ user: user._id, deletedAt: null })
      .sort({ date: 1, _id: 1 })
      .lean();
    expect(allRows).toHaveLength(3);

    const replay = { bank: 0, cash: 0, prepaid: 0 };
    for (const row of allRows) {
      for (const d of calculateSignedDeltas(row)) {
        replay[d.account] += d.deltaInPiastres;
      }
      expect(row.runningBalancesInPiastres).toEqual(replay);
    }
    expect(replay.bank).toBe(900000); // 10,000 - 125.50 - 874.50 = 9,000.00 EGP

    const parity = await verifyUserPerBucketParity(user._id);
    expect(parity.isBalanced).toBe(true);
    expect(parity.buckets.bank.accountSumInPiastres).toBe(900000);
  });

  // =========================================================================
  // T6a-1 (R6a-1, R6a-3, R5-2, MAJOR-1, MAJOR-2): CRUD, 4->3 mapping,
  // Bank->Bank transfer & soft-delete reversal, non-zero delete 400, RBAC/IDOR
  // =========================================================================
  test('T6a-1 [R6a-1, R6a-3, R5-2]: 4->3 CRUD, non-zero & sole-default delete guards, Bank->Bank transfer & soft-delete reversal, bridges, RBAC & IDOR', async () => {
    const { user: owner, token: ownerToken } = await createUserWithToken('owner_t6a1', 'manager');
    const { token: viewerToken } = await createUserWithToken('viewer_t6a1', 'viewer', owner._id);
    const { token: otherToken } = await createUserWithToken('other_t6a1', 'manager');

    // 1. Create accounts across all 4 types (Bank, Cash, Prepaid, EWallet)
    const cibRes = await request(app)
      .post('/api/bank-accounts')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'CIB Checking', accountType: 'Bank', institution: 'CIB', last4: '1234', isDefault: true });
    expect(cibRes.status).toBe(201);
    expect(cibRes.body.data.legacyBucket).toBe('bank');
    const cibId = cibRes.body.data._id;

    const nbeRes = await request(app)
      .post('/api/bank-accounts')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'NBE Savings', accountType: 'Bank', institution: 'NBE', last4: '5678' });
    expect(nbeRes.status).toBe(201);
    expect(nbeRes.body.data.legacyBucket).toBe('bank');
    const nbeId = nbeRes.body.data._id;

    const cashRes = await request(app)
      .post('/api/bank-accounts')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Cash Wallet', accountType: 'Cash', isDefault: true });
    expect(cashRes.status).toBe(201);
    expect(cashRes.body.data.legacyBucket).toBe('cash');

    const prepaidRes = await request(app)
      .post('/api/bank-accounts')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Telda Card', accountType: 'Prepaid', last4: '4321', isDefault: true });
    expect(prepaidRes.status).toBe(201);
    expect(prepaidRes.body.data.legacyBucket).toBe('prepaid');

    const ewalletRes = await request(app)
      .post('/api/bank-accounts')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Vodafone Cash', accountType: 'EWallet' });
    expect(ewalletRes.status).toBe(201);
    expect(ewalletRes.body.data.legacyBucket).toBe('prepaid');
    const ewalletId = ewalletRes.body.data._id;

    // 2. Viewer 403 & Cross-Tenant IDOR 404
    const viewerCreate = await request(app)
      .post('/api/bank-accounts')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ name: 'Blocked', accountType: 'Bank', last4: '9999' });
    expect(viewerCreate.status).toBe(403);

    const idorGet = await request(app)
      .get(`/api/bank-accounts/${cibId}`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(idorGet.status).toBe(404);

    // 3. Deposit 20,000 EGP into CIB
    const depRes = await request(app)
      .post('/api/expenditures')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        date: '2026-02-01T12:00:00.000Z',
        transactionValue: 20000,
        transactionType: 'T',
        paymentMethod: 'Bank',
        bankAccountId: cibId,
        categories: ['Salary & Income'],
        description: 'Salary into CIB',
      });
    expect(depRes.status).toBe(201);

    // 4. R5-2: Same-account CIB -> CIB transfer must fail with 400
    const selfTx = await request(app)
      .post('/api/expenditures')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        date: '2026-02-02T12:00:00.000Z',
        transactionValue: 5000,
        transactionType: 'na',
        paymentMethod: 'Bank',
        fromAccount: 'Bank',
        toAccount: 'Bank',
        bankAccountId: cibId,
        toBankAccountId: cibId,
        categories: ['Transfer'],
        description: 'Invalid self transfer',
      });
    expect(selfTx.status).toBe(400);

    // 5. R5-2 + MAJOR-1: Distinct same-bucket Bank->Bank transfer CIB -> NBE (6,000 EGP)
    const bankToBankRes = await request(app)
      .post('/api/expenditures')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        date: '2026-02-02T12:00:00.000Z',
        transactionValue: 6000,
        transactionType: 'na',
        paymentMethod: 'Bank',
        fromAccount: 'Bank',
        toAccount: 'Bank',
        bankAccountId: cibId,
        toBankAccountId: nbeId,
        categories: ['Transfer'],
        description: 'Move savings CIB -> NBE',
      });
    expect(bankToBankRes.status).toBe(201);

    let cibDoc = await BankAccount.findById(cibId).lean();
    let nbeDoc = await BankAccount.findById(nbeId).lean();
    expect(cibDoc.currentBalanceInPiastres).toBe(1400000); // 14,000 EGP
    expect(nbeDoc.currentBalanceInPiastres).toBe(600000); // 6,000 EGP

    // 6. MAJOR-2: Deleting NBE while balance is non-zero must return 400
    const delNonZero = await request(app)
      .delete(`/api/bank-accounts/${nbeId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(delNonZero.status).toBe(400);

    // 7. MAJOR-1: Soft-deleting the CIB -> NBE transfer must restore CIB to 20,000 & NBE to 0!
    const delTransfer = await request(app)
      .delete(`/api/expenditures/${bankToBankRes.body._id}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(delTransfer.status).toBe(200);

    cibDoc = await BankAccount.findById(cibId).lean();
    nbeDoc = await BankAccount.findById(nbeId).lean();
    expect(cibDoc.currentBalanceInPiastres).toBe(2000000); // Restored to 20,000 EGP
    expect(nbeDoc.currentBalanceInPiastres).toBe(0); // Restored to 0 EGP

    // 8. MAJOR-2: Deleting zero-balance non-default EWallet succeeds (200), deleting sole default Cash fails (400)
    const delZeroEwallet = await request(app)
      .delete(`/api/bank-accounts/${ewalletId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(delZeroEwallet.status).toBe(200);

    const delSoleDefault = await request(app)
      .delete(`/api/bank-accounts/${cashRes.body.data._id}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(delSoleDefault.status).toBe(400);

    // 9. Exercise incomeBridge (Paycheck) + cardPaymentBridge (CardPayment) and verify 0-piastre per-bucket parity
    const paycheck = await Paycheck.create({
      user: owner._id,
      period: '2026-02',
      payDate: new Date('2026-02-05T12:00:00.000Z'),
      grossSalary: 15000,
      netPay: 12000,
      netPayInPiastres: 1200000,
    });
    await createExpenditureFromPaycheck(paycheck, 'Bank', owner._id);

    const card = await CreditCard.create({
      user: owner._id,
      name: 'CIB Platinum',
      bank: 'CIB',
      limit: 50000,
      billingCycleDay: 15,
      currentBalance: 3000,
    });
    const cardPayment = await CardPayment.create({
      user: owner._id,
      card: card._id,
      amount: 3000,
      amountInPiastres: 300000,
      date: new Date('2026-02-06T12:00:00.000Z'),
      paymentSource: 'Bank',
    });
    await createExpenditureFromCardPayment(cardPayment, card, owner._id);

    const parity = await verifyUserPerBucketParity(owner._id);
    expect(parity.isBalanced).toBe(true);
    expect(parity.buckets.bank.accountSumInPiastres).toBe(2900000); // 20,000 + 12,000 - 3,000
  });

  // =========================================================================
  // T6a-2 (R6a-4): Lazy-seed + Per-Bucket Pre-Checkpoint Reverse-Replay +
  // Same-Timestamp Ties + Idempotency + Missing-Checkpoint Block
  // =========================================================================
  test('T6a-2 [R6a-4]: lazy-seed un-migrated write, per-bucket reverse-replay across different checkpoints, same-timestamp ties, idempotency, and missing-checkpoint block', async () => {
    // Part A: Un-migrated user with existing Expenditure row writes a backdated expense -> lazy-seed parity -> idempotent migration
    const { user: lazyUser, token: lazyToken } = await createUserWithToken('lazy_user_t6a2', 'manager');
    await Expenditure.create({
      user: lazyUser._id,
      date: new Date('2026-03-10T12:00:00.000Z'),
      transactionValue: 5000,
      transactionValueInPiastres: 500000,
      transactionType: 'T',
      paymentMethod: 'Bank',
      bank: 5000,
      bankInPiastres: 500000,
      runningBalances: { bank: 5000, cash: 0, prepaid: 0 },
      runningBalancesInPiastres: { bank: 500000, cash: 0, prepaid: 0 },
    });
    expect(await BankAccount.countDocuments({ user: lazyUser._id })).toBe(0);

    const backdatedRes = await request(app)
      .post('/api/expenditures')
      .set('Authorization', `Bearer ${lazyToken}`)
      .send({
        date: '2026-03-05T12:00:00.000Z',
        transactionValue: 1200,
        transactionType: 'W',
        paymentMethod: 'Bank',
        categories: ['Bills'],
        description: 'Backdated utility bill',
      });
    expect(backdatedRes.status).toBe(201);
    expect(await BankAccount.countDocuments({ user: lazyUser._id, deletedAt: null })).toBe(3);

    const lazyParity = await verifyUserPerBucketParity(lazyUser._id);
    expect(lazyParity.isBalanced).toBe(true);
    expect(lazyParity.buckets.bank.accountSumInPiastres).toBe(380000);

    const mig1 = await migrateUserMultiBankAccounts({ userId: lazyUser._id });
    const mig2 = await migrateUserMultiBankAccounts({ userId: lazyUser._id });
    expect(mig1.parity.isBalanced).toBe(true);
    expect(mig2.parity.isBalanced).toBe(true);
    expect(mig2.finalBalancesInPiastres).toEqual(mig1.finalBalancesInPiastres);

    // Part B: Different first-valid-checkpoint rows per bucket with pre- and post-checkpoint rows + same-timestamp tie
    const { user: replayUser } = await createUserWithToken('replay_user_t6a2', 'manager');
    const rawColl = mongoose.connection.db.collection('expenditures');
    const id1 = new mongoose.Types.ObjectId('65f000000000000000000001');
    const id2 = new mongoose.Types.ObjectId('65f000000000000000000002');
    const id3 = new mongoose.Types.ObjectId('65f000000000000000000003');
    const id4 = new mongoose.Types.ObjectId('65f000000000000000000004');
    const sameTs = new Date('2026-04-02T12:00:00.000Z');

    // True opening balances before Jan 1: bank = 1000.00 (100000), cash = 500.00 (50000), prepaid = 0
    // Row 1 (Apr 1): Bank +100.00 (no bank checkpoint; cash checkpoint = 500.00)
    // Row 2 (Apr 2, id2): Bank +200.00 (bank checkpoint = 1300.00 -> pre-cp = 1100.00 -> reverse row1 -> opening = 1000.00!)
    // Row 3 (Apr 2, id3 — same timestamp tie): Cash -150.00 (cash becomes 350.00)
    // Row 4 (Apr 3, id4): Bank -50.00 (bank becomes 1250.00)
    await rawColl.insertMany([
      {
        _id: id1,
        user: replayUser._id,
        date: new Date('2026-04-01T12:00:00.000Z'),
        transactionValue: 100,
        transactionValueInPiastres: 10000,
        transactionType: 'T',
        paymentMethod: 'Bank',
        runningBalances: { cash: 500 },
        deletedAt: null,
      },
      {
        _id: id2,
        user: replayUser._id,
        date: sameTs,
        transactionValue: 200,
        transactionValueInPiastres: 20000,
        transactionType: 'T',
        paymentMethod: 'Bank',
        runningBalances: { bank: 1300, cash: 500 },
        deletedAt: null,
      },
      {
        _id: id3,
        user: replayUser._id,
        date: sameTs,
        transactionValue: 150,
        transactionValueInPiastres: 15000,
        transactionType: 'W',
        paymentMethod: 'Cash',
        runningBalances: { bank: 1300, cash: 350 },
        deletedAt: null,
      },
      {
        _id: id4,
        user: replayUser._id,
        date: new Date('2026-04-03T12:00:00.000Z'),
        transactionValue: 50,
        transactionValueInPiastres: 5000,
        transactionType: 'W',
        paymentMethod: 'Bank',
        runningBalances: { bank: 1250, cash: 350 },
        deletedAt: null,
      },
    ]);

    const replayResult = await migrateUserMultiBankAccounts({ userId: replayUser._id });
    expect(replayResult.openingBalanceInPiastres).toEqual({
      bank: 100000, // Exact: no double-counting of Row 1!
      cash: 50000,
      prepaid: 0,
    });
    expect(replayResult.finalBalancesInPiastres).toEqual({
      bank: 125000,
      cash: 35000,
      prepaid: 0,
    });
    expect(replayResult.parity.isBalanced).toBe(true);

    // Part C: Corrupted ledger with activity in bank bucket but ZERO valid checkpoints -> must block
    const { user: brokenUser } = await createUserWithToken('broken_user_t6a2', 'manager');
    await rawColl.insertOne({
      user: brokenUser._id,
      date: new Date('2026-05-01T12:00:00.000Z'),
      transactionValue: 250,
      transactionValueInPiastres: 25000,
      transactionType: 'W',
      paymentMethod: 'Bank',
      deletedAt: null,
    });

    await expect(migrateUserMultiBankAccounts({ userId: brokenUser._id })).rejects.toMatchObject({
      statusCode: 400,
      blockedBuckets: ['bank'],
    });
  });

  // =========================================================================
  // T6b-W3a (R6a-5, MINOR-2): Cross-Version EJSON Backup Round-Trip
  // =========================================================================
  test('T6b-W3a [R6a-5]: post-Phase-3 EJSON backup restores bankaccounts losslessly and pre-Phase-3 backup nullifies dangling refs & auto-seeds defaults', async () => {
    const { user, token } = await createUserWithToken('backup_user_t6b', 'manager');

    // Create named account + deposit so bankaccounts & expenditures are populated
    const accRes = await request(app)
      .post('/api/bank-accounts')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'QNB Main', accountType: 'Bank', last4: '2468', isDefault: true });
    expect(accRes.status).toBe(201);

    await request(app)
      .post('/api/expenditures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        date: '2026-06-01T12:00:00.000Z',
        transactionValue: 7500,
        transactionType: 'T',
        paymentMethod: 'Bank',
        bankAccountId: accRes.body.data._id,
        categories: ['Salary & Income'],
        description: 'QNB salary',
      });

    // 1. Post-Phase-3 export -> wipe -> import
    const postP3Buffer = await buildEjsonBackup();
    const parsedPost = EJSON.parse(postP3Buffer.toString('utf-8'));
    expect(Array.isArray(parsedPost.data.bankaccounts)).toBe(true);
    expect(parsedPost.data.bankaccounts.length).toBeGreaterThanOrEqual(3);

    await BankAccount.deleteMany({});
    await Expenditure.deleteMany({});
    await importBackupBuffer(postP3Buffer, { allowUsers: false });

    const restoredParity = await verifyUserPerBucketParity(user._id);
    expect(restoredParity.isBalanced).toBe(true);
    expect(restoredParity.buckets.bank.accountSumInPiastres).toBe(750000);

    // 2. Pre-Phase-3 backup (remove `bankaccounts` key, leave dangling `bankAccountId` on expenditure)
    delete parsedPost.data.bankaccounts;
    const preP3Buffer = Buffer.from(EJSON.stringify(parsedPost), 'utf-8');

    await importBackupBuffer(preP3Buffer, { allowUsers: false });

    const expAfterPre = await Expenditure.findOne({ user: user._id }).lean();
    expect(expAfterPre.bankAccountId).toBeNull();
    expect(expAfterPre.toBankAccountId).toBeNull();

    const preParity = await verifyUserPerBucketParity(user._id);
    expect(preParity.isBalanced).toBe(true);
    expect(preParity.buckets.bank.accountSumInPiastres).toBe(750000);
  });

  // =========================================================================
  // T6c (R6a-2): Tenant-Scoped Feature Flag RBAC, Isolation & Rollback
  // =========================================================================
  test('T6c [R6a-2]: admin-only tenant feature-flag toggle isolates tenants, rolls back cleanly, and preserves dual-write when flag=false', async () => {
    const { token: adminToken } = await createUserWithToken('admin_t6c', 'admin');
    const { user: tenantA, token: managerToken } = await createUserWithToken('tenantA_t6c', 'manager');
    const { user: tenantB } = await createUserWithToken('tenantB_t6c', 'manager');
    const { token: viewerToken } = await createUserWithToken('viewer_t6c', 'viewer', tenantA._id);

    // Default is false for both tenants
    expect(await isMultiBankEnabled(tenantA._id)).toBe(false);
    expect(await isMultiBankEnabled(tenantB._id)).toBe(false);

    // Manager & Viewer are forbidden (403)
    const mgrToggle = await request(app)
      .put(`/api/admin/users/${tenantA._id}/feature-flags`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ multiBankLiquidBalanceEnabled: true });
    expect(mgrToggle.status).toBe(403);

    const vwrToggle = await request(app)
      .put(`/api/admin/users/${tenantA._id}/feature-flags`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ multiBankLiquidBalanceEnabled: true });
    expect(vwrToggle.status).toBe(403);

    // Admin enables for Tenant A only
    const enableRes = await request(app)
      .put(`/api/admin/users/${tenantA._id}/feature-flags`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ multiBankLiquidBalanceEnabled: true });
    expect(enableRes.status).toBe(200);
    expect(enableRes.body.data.featureFlags.multiBankLiquidBalanceEnabled).toBe(true);

    expect(await isMultiBankEnabled(tenantA._id)).toBe(true);
    expect(await isMultiBankEnabled(tenantB._id)).toBe(false);

    // Admin rolls Tenant A back to false
    const rollbackRes = await request(app)
      .put(`/api/admin/users/${tenantA._id}/feature-flags`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ multiBankLiquidBalanceEnabled: false });
    expect(rollbackRes.status).toBe(200);
    expect(await isMultiBankEnabled(tenantA._id)).toBe(false);

    // While flag === false, dual-write continues keeping BankAccount in 0-piastre parity
    const expRes = await request(app)
      .post('/api/expenditures')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        date: '2026-07-01T12:00:00.000Z',
        transactionValue: 4200,
        transactionType: 'T',
        paymentMethod: 'Cash',
        categories: ['Salary & Income'],
        description: 'Cash inflow while flag=false',
      });
    expect(expRes.status).toBe(201);

    const parity = await verifyUserPerBucketParity(tenantA._id);
    expect(parity.isBalanced).toBe(true);
    expect(parity.buckets.cash.accountSumInPiastres).toBe(420000);
  });
});
