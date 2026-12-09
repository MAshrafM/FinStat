// backend/tests/integration/a2_4bIndexesAndPiastres.test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const mongoose = require('mongoose');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');

const User = require('../../models/User');
const Budget = require('../../models/Budget');
const Expenditure = require('../../models/Expenditure');
const RecurringSuggestion = require('../../models/RecurringSuggestion');
const Paycheck = require('../../models/Paycheck');
const SalaryProfile = require('../../models/SalaryProfile');
const CreditCard = require('../../models/CreditCard');
const CardTransaction = require('../../models/CardTransaction');
const SocialInsurance = require('../../models/SocialInsurance');
const TaxBracket = require('../../models/TaxBracket');
const Loan = require('../../models/Loan');
const Person = require('../../models/Person');
const PiastreShadowMetric = require('../../models/PiastreShadowMetric');

const {
  runExplainBenchmarks,
  pruneRedundantIndexes,
  rollbackPrunedIndexes,
} = require('../../scripts/pruneAndBenchmarkIndexes');
const {
  runPiastreBackfill,
  rollbackPiastreBackfill,
} = require('../../scripts/backfillA2_4bPiastres');
const { normalizeBackupDocPiastres } = require('../../utils/backupImporter');

describe('Phase A2-4b: Index Pruning, EXPLAIN Benchmarks & Integer-Piastre Integrity', () => {
  let userId;

  beforeAll(async () => {
    await connect();
    await Promise.all([
      Expenditure.createIndexes(),
      Loan.createIndexes(),
      Person.createIndexes(),
      CardTransaction.createIndexes(),
    ]);
  }, 30000);

  beforeEach(async () => {
    await clearDatabase();
    const user = await User.create({
      username: 'a24b_user',
      email: 'a24b@example.com',
      password: 'Password123!',
    });
    userId = user._id;
  });

  afterAll(async () => {
    await closeDatabase();
  });

  test('1. Expenditure, Loan, and Person expose pruned partial/compound indexes and pass prune/rollback without IndexOptionsConflict', async () => {
    // Simulate a legacy DB that still has non-partial linked*Id and shadowed indexes
    await rollbackPrunedIndexes();
    let expIndexes = await Expenditure.collection.indexes();
    expect(expIndexes.some((i) => i.name === 'user_1_date_1__id_1')).toBe(true);
    const legacyLinkedPaycheck = expIndexes.find((i) => i.name === 'linkedPaycheckId_1');
    expect(legacyLinkedPaycheck).toBeDefined();
    expect(legacyLinkedPaycheck.partialFilterExpression).toBeUndefined();

    // Prune must drop legacy non-partial indexes BEFORE creating partial replacements (no code 85)
    const pruneRes = await pruneRedundantIndexes();
    expect(pruneRes.dropped.expenditures).toContain('user_1_date_1__id_1');
    expect(pruneRes.dropped.expenditures).toContain('linkedPaycheckId_1');
    expect(pruneRes.dropped.loans).toContain('user_1');
    expect(pruneRes.dropped.people).toContain('user_1');

    expIndexes = await Expenditure.collection.indexes();
    expect(expIndexes.some((i) => i.name === 'user_1_date_1__id_1')).toBe(false);
    expect(expIndexes.some((i) => i.name === 'paidWithCreditCard_1')).toBe(false);
    const partialLinkedPaycheck = expIndexes.find((i) => i.name === 'linkedPaycheckId_1');
    expect(partialLinkedPaycheck.partialFilterExpression).toEqual({
      linkedPaycheckId: { $type: 'objectId' },
    });

    // EXPLAIN benchmark confirms IXSCAN on ledger propagation range scan
    const benchmarks = await runExplainBenchmarks(userId);
    const ledgerScan = benchmarks.find((b) => b.queryName === 'expenditure_ledger_propagation_range');
    expect(ledgerScan.winningStage).toBe('IXSCAN');
    expect(ledgerScan.indexName).toBe('user_1_deletedAt_1_date_-1__id_-1');
  });

  test('2. Dual-write pre(save) AND pre(findOneAndUpdate) keep *InPiastres synced across all 8 models', async () => {
    const budget = await Budget.create({
      user: userId,
      category: 'Food',
      period: 'monthly',
      year: 2026,
      month: 5,
      amount: 1234.56,
    });
    expect(budget.amountInPiastres).toBe(123456);

    const updatedBudget = await Budget.findOneAndUpdate(
      { _id: budget._id },
      { $set: { amount: 2500.75 } },
      { new: true }
    );
    expect(updatedBudget.amountInPiastres).toBe(250075);

    const exp = await Expenditure.create({
      user: userId,
      date: new Date('2026-05-10T12:00:00.000Z'),
      description: 'Split Groceries',
      transactionValue: 300.5,
      transactionValueInPiastres: 30050,
      transactionType: 'W',
      paymentMethod: 'Bank',
      splits: [
        { category: 'Food', amount: 200.25 },
        { category: 'Household', amount: 100.25 },
      ],
    });
    expect(exp.splits[0].amountInPiastres).toBe(20025);
    expect(exp.splits[1].amountInPiastres).toBe(10025);

    const updatedExp = await Expenditure.findOneAndUpdate(
      { _id: exp._id },
      { $set: { splits: [{ category: 'Food', amount: 300.5 }] } },
      { new: true }
    );
    expect(updatedExp.splits[0].amountInPiastres).toBe(30050);

    const suggestion = await RecurringSuggestion.create({
      user: userId,
      description: 'Gym',
      category: 'Health',
      amount: 450.25,
      frequency: 'monthly',
      confidenceScore: 90,
      detectedFrom: new Date('2026-01-01'),
      detectedTo: new Date('2026-04-01'),
    });
    expect(suggestion.amountInPiastres).toBe(45025);

    const paycheck = await Paycheck.create({
      user: userId,
      period: '2026-05',
      payDate: new Date('2026-05-28'),
      grossSalary: 10000,
      netPay: 8500,
      martyrsFund: 5,
      priorYtdGross: 40000,
      cumulativeYtdGross: 50000,
      components: [{ name: 'Basic', value: 10000, category: 'basic' }],
      taxDetails: { taxableIncome: 8000, expectedTax: 1000, actualTax: 1000 },
      insuranceDetails: { insurableIncome: 10000, expectedEmployeeShare: 495, actualEmployeeShare: 495 },
    });
    expect(paycheck.components[0].valueInPiastres).toBe(1000000);
    expect(paycheck.taxDetails.actualTaxInPiastres).toBe(100000);
    expect(paycheck.insuranceDetails.actualEmployeeShareInPiastres).toBe(49500);
    expect(paycheck.martyrsFundInPiastres).toBe(500);
    expect(paycheck.priorYtdGrossInPiastres).toBe(4000000);
    expect(paycheck.cumulativeYtdGrossInPiastres).toBe(5000000);

    const profile = await SalaryProfile.create({
      user: userId,
      name: 'Main Job',
      components: [
        { name: 'Base', type: 'fixed', value: 15000, category: 'basic' },
        { name: 'Bonus Pct', type: 'percentage', value: 10, category: 'bonus' },
      ],
    });
    expect(profile.components[0].valueInPiastres).toBe(1500000);
    expect(profile.components[1].valueInPiastres).toBe(0);

    const card = await CreditCard.create({
      user: userId,
      name: 'Visa',
      bank: 'CIB',
      limit: 50000,
      billingCycleDay: 15,
      statementDay: 15,
      dueDay: 5,
    });
    const tx = await CardTransaction.create({
      user: userId,
      card: card._id,
      description: 'Laptop Installment',
      amount: 12000,
      date: new Date('2026-05-01'),
      type: 'Installment',
      installmentDetails: { months: 12, monthlyPrincipal: 1000, interest: 120.5 },
    });
    expect(tx.amountInPiastres).toBe(1200000);
    expect(tx.installmentDetails.monthlyPrincipalInPiastres).toBe(100000);
    expect(tx.installmentDetails.interestInPiastres).toBe(12050);

    const si = await SocialInsurance.create({
      year: 2026,
      maxInsurableIncome: 14500,
      minInsurableIncome: 2300,
    });
    expect(si.maxInsurableIncomeInPiastres).toBe(1450000);
    expect(si.minInsurableIncomeInPiastres).toBe(230000);

    const tb = await TaxBracket.create({
      country: 'Egypt',
      year: 2026,
      personalExemption: 20000,
      brackets: [{ level: 1, from: 0, to: 40000, rate: 0 }],
    });
    expect(tb.personalExemptionInPiastres).toBe(2000000);
    expect(tb.brackets[0].toInPiastres).toBe(4000000);
  });

  test('3. backfillA2_4bPiastres dry-run, execute, PiastreShadowMetric, rollback, and backupImporter normalization', async () => {
    // Insert a legacy raw budget missing amountInPiastres directly into collection
    const legacyId = new mongoose.Types.ObjectId();
    await Budget.collection.insertOne({
      _id: legacyId,
      user: userId,
      category: 'Utilities',
      period: 'monthly',
      year: 2026,
      month: 4,
      amount: 750.5,
      deletedAt: null,
    });

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'finstat-a24b-'));
    try {
      const dryRun = await runPiastreBackfill({ execute: false, recordMetrics: true, snapshotDir: tmpDir });
      expect(dryRun.models.Budget.toUpdate).toBe(1);

      const metric = await PiastreShadowMetric.findOne({ modelName: 'Budget', fieldName: 'amountInPiastres' }).lean();
      expect(metric).not.toBeNull();
      expect(metric.divergenceCount).toBe(1);
      expect(metric.maxDeltaPiastres).toBe(75050);

      const execRes = await runPiastreBackfill({ execute: true, recordMetrics: true, snapshotDir: tmpDir });
      expect(execRes.snapshotPath).toBeTruthy();

      const updatedRaw = await Budget.collection.findOne({ _id: legacyId });
      expect(updatedRaw.amountInPiastres).toBe(75050);

      // Rollback restores original unset state
      await rollbackPiastreBackfill(execRes.snapshotPath);
      const rolledBackRaw = await Budget.collection.findOne({ _id: legacyId });
      expect(rolledBackRaw.amountInPiastres).toBeUndefined();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // Legacy backup import normalization computes missing *InPiastres
    const normalizedBudget = normalizeBackupDocPiastres('budgets', { amount: 999.95 });
    expect(normalizedBudget.amountInPiastres).toBe(99995);

    const normalizedExp = normalizeBackupDocPiastres('expenditures', {
      transactionValue: 500,
      splits: [{ category: 'Food', amount: 500 }],
    });
    expect(normalizedExp.transactionValueInPiastres).toBe(50000);
    expect(normalizedExp.splits[0].amountInPiastres).toBe(50000);
  });
});
