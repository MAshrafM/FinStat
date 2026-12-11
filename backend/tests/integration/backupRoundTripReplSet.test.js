// backend/tests/integration/backupRoundTripReplSet.test.js
const mongoose = require('mongoose');
const { EJSON } = require('bson');
const { connect, closeDatabase, clearDatabase } = require('../helpers/testDbReplSet');
const User = require('../../models/User');
const Expenditure = require('../../models/Expenditure');
const Certificate = require('../../models/Certificate');
const Budget = require('../../models/Budget');
const { buildEjsonBackup } = require('../../utils/backupExporter');
const { importBackupBuffer } = require('../../utils/backupImporter');

describe('Phase A2-6a [AUD2-QA-002]: Real MongoDB Replica-Set Backup/Restore Round-Trip Fidelity', () => {
  jest.setTimeout(60000);

  beforeAll(async () => {
    await connect();
    await Promise.all([
      User.createIndexes(),
      Expenditure.createIndexes(),
      Certificate.createIndexes(),
      Budget.createIndexes(),
    ]);
  });

  afterEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  test('T5a: exports and restores EJSON across real MongoDB RS preserving BSON types, piastres, and indexes', async () => {
    const user = await User.create({
      username: 'roundtrip_user',
      email: 'roundtrip@finstat.test',
      password: 'hashed_password_value',
      role: 'admin',
      totpEnabled: true,
      totpSecret: 'SHOULD_BE_STRIPPED',
    });

    const txDate = new Date('2026-10-15T12:30:00.000Z');
    const exp = await Expenditure.create({
      user: user._id,
      date: txDate,
      description: 'Supermarket run',
      category: 'Groceries',
      account: 'Bank',
      transactionType: 'W',
      transactionValue: 450.75,
      transactionValueInPiastres: 45075,
      bankBalanceAfter: 9549.25,
    });

    const cert = await Certificate.create({
      user: user._id,
      name: 'NBE 20% CD',
      amount: 100000,
      interest: 20,
      period: 12,
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      status: 'active',
    });

    const budget = await Budget.create({
      user: user._id,
      category: 'Groceries',
      amount: 5000,
      period: 'monthly',
      year: 2026,
      month: 10,
    });

    // Capture live index names before export
    const preExpIndexes = (await mongoose.connection.db.collection('expenditures').indexes()).map(
      (i) => i.name
    );

    // 1. Export real EJSON backup from MongoDB RS
    const ejsonString = await buildEjsonBackup();
    const buffer = Buffer.from(ejsonString, 'utf-8');

    // 2. Wipe & mutate live DB to prove restore actually repopulates from EJSON
    await Promise.all([
      User.deleteMany({}),
      Expenditure.deleteMany({}),
      Certificate.deleteMany({}),
      Budget.deleteMany({}),
    ]);
    expect(await Expenditure.countDocuments({})).toBe(0);

    // 3. Restore from EJSON buffer
    const importResult = await importBackupBuffer(buffer, {
      dryRun: false,
      allowUsers: true,
      userId: user._id,
    });
    expect(importResult.success).toBe(true);

    // 4. Verify exact BSON types, values, piastres, sanitized user, and preserved indexes
    const restoredUser = await mongoose.connection.db
      .collection('users')
      .findOne({ _id: user._id });
    expect(restoredUser).not.toBeNull();
    expect(restoredUser._id).toBeInstanceOf(mongoose.Types.ObjectId);
    expect(restoredUser.username).toBe('roundtrip_user');
    expect(restoredUser.totpEnabled).toBe(false);
    expect(restoredUser.totpSecret).toBeUndefined();

    const restoredExp = await mongoose.connection.db
      .collection('expenditures')
      .findOne({ _id: exp._id });
    expect(restoredExp).not.toBeNull();
    expect(restoredExp._id).toBeInstanceOf(mongoose.Types.ObjectId);
    expect(restoredExp.user).toBeInstanceOf(mongoose.Types.ObjectId);
    expect(restoredExp.date).toBeInstanceOf(Date);
    expect(restoredExp.date.toISOString()).toBe(txDate.toISOString());
    expect(restoredExp.transactionValue).toBe(450.75);
    expect(restoredExp.transactionValueInPiastres).toBe(45075);

    const restoredCert = await mongoose.connection.db
      .collection('certificates')
      .findOne({ _id: cert._id });
    expect(restoredCert).not.toBeNull();
    expect(restoredCert.amount).toBe(100000);

    const restoredBudget = await mongoose.connection.db
      .collection('budgets')
      .findOne({ _id: budget._id });
    expect(restoredBudget).not.toBeNull();
    expect(restoredBudget.amountInPiastres).toBe(500000);

    const postExpIndexes = (await mongoose.connection.db.collection('expenditures').indexes()).map(
      (i) => i.name
    );
    expect(postExpIndexes.sort()).toEqual(preExpIndexes.sort());
  });

  test('T5b: atomically rolls back all collections on mid-restore failure preserving pre-existing live data', async () => {
    const user = await User.create({
      username: 'rollback_user',
      email: 'rollback@finstat.test',
      password: 'hashed_password_value',
    });

    const originalBudget = await Budget.create({
      user: user._id,
      category: 'Original Live Budget',
      amount: 7500,
      period: 'monthly',
      year: 2026,
      month: 11,
    });

    // Craft a backup where budgets succeeds first, then expenditures fails with duplicate _id (E11000)
    const dupId = new mongoose.Types.ObjectId();
    const corruptBackup = {
      version: '1.0',
      exportedAt: new Date().toISOString(),
      data: {
        budgets: [
          {
            _id: new mongoose.Types.ObjectId(),
            user: user._id,
            category: 'Replaced Budget That Must Roll Back',
            amount: 999,
            period: 'monthly',
            year: 2026,
            month: 11,
          },
        ],
        expenditures: [
          {
            _id: dupId,
            user: user._id,
            date: new Date(),
            description: 'First dup',
            transactionValue: 100,
          },
          {
            _id: dupId,
            user: user._id,
            date: new Date(),
            description: 'Second dup triggers E11000',
            transactionValue: 200,
          },
        ],
      },
    };

    const buffer = Buffer.from(EJSON.stringify(corruptBackup), 'utf-8');

    await expect(
      importBackupBuffer(buffer, { dryRun: false, allowUsers: false, userId: user._id })
    ).rejects.toThrow(/E11000|duplicate key/i);

    // Live budget must be completely preserved due to ACID RS transaction rollback
    const budgetsAfter = await mongoose.connection.db.collection('budgets').find({}).toArray();
    expect(budgetsAfter).toHaveLength(1);
    expect(budgetsAfter[0]._id.toString()).toBe(originalBudget._id.toString());
    expect(budgetsAfter[0].category).toBe('Original Live Budget');
    expect(budgetsAfter[0].amountInPiastres).toBe(750000);
  });
});
