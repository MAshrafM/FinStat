// backend/scripts/pruneAndBenchmarkIndexes.js
/**
 * Phase A2-4b (AUD2-DB-007, AUD2-DB-013, AUD2-DB-021):
 * Index EXPLAIN benchmark, safe pruning of redundant/non-sparse indexes, and rollback.
 *
 * Usage:
 *   node backend/scripts/pruneAndBenchmarkIndexes.js --explain
 *   node backend/scripts/pruneAndBenchmarkIndexes.js --prune
 *   node backend/scripts/pruneAndBenchmarkIndexes.js --rollback
 */
const mongoose = require('mongoose');
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const Expenditure = require('../models/Expenditure');
const Loan = require('../models/Loan');
const Person = require('../models/Person');
const CardTransaction = require('../models/CardTransaction');
const Certificate = require('../models/Certificate');

const LINKED_ID_FIELDS = [
  'linkedCardTransactionId',
  'linkedCardPaymentId',
  'linkedPaycheckId',
  'linkedGoldId',
  'linkedCertificateId',
  'linkedTradeId',
  'linkedCurrencyId',
  'linkedMfTradeId',
  'linkedRecurringBillId',
];

const SHADOWED_EXPENDITURE_INDEXES = [
  'user_1_date_-1__id_-1',
  'user_1_date_1__id_1',
  'user_1_deletedAt_1',
  'paidWithCreditCard_1',
  'settledFromBank_1',
  'bridgeDirection_1',
];

const SHADOWED_LOAN_INDEXES = ['user_1', 'status_1'];
const SHADOWED_PERSON_INDEXES = ['user_1'];

function extractWinningPlanInfo(explainResult) {
  const planner = explainResult?.queryPlanner?.winningPlan || {};
  const stats = explainResult?.executionStats || {};

  function findIndexStage(node) {
    if (!node || typeof node !== 'object') return null;
    if (node.stage === 'IXSCAN' || node.indexName) {
      return { stage: node.stage || 'IXSCAN', indexName: node.indexName || null };
    }
    if (node.inputStage) {
      const found = findIndexStage(node.inputStage);
      if (found) return found;
    }
    if (Array.isArray(node.inputStages)) {
      for (const child of node.inputStages) {
        const found = findIndexStage(child);
        if (found) return found;
      }
    }
    return null;
  }

  const ix = findIndexStage(planner);
  return {
    winningStage: ix ? ix.stage : (planner.stage || 'UNKNOWN'),
    indexName: ix ? ix.indexName : null,
    docsExamined: stats.totalDocsExamined ?? null,
    keysExamined: stats.totalKeysExamined ?? null,
  };
}

async function runExplainBenchmarks(sampleUserId = new mongoose.Types.ObjectId()) {
  const sampleDate = new Date('2026-01-15T12:00:00.000Z');
  const sampleOid = new mongoose.Types.ObjectId();

  const queries = [
    {
      name: 'expenditure_list_desc',
      run: () =>
        Expenditure.find({ user: sampleUserId, deletedAt: null })
          .sort({ date: -1, _id: -1 })
          .limit(50)
          .explain('executionStats'),
    },
    {
      name: 'expenditure_ledger_propagation_range',
      run: () =>
        Expenditure.find({
          user: sampleUserId,
          deletedAt: null,
          $or: [
            { date: { $gt: sampleDate } },
            { date: sampleDate, _id: { $gt: sampleOid } },
          ],
        })
          .sort({ date: 1, _id: 1 })
          .explain('executionStats'),
    },
    {
      name: 'expenditure_category_filter',
      run: () =>
        Expenditure.find({ user: sampleUserId, categories: 'Food' }).explain('executionStats'),
    },
    {
      name: 'expenditure_card_settlement',
      run: () =>
        Expenditure.find({
          user: sampleUserId,
          paidWithCreditCard: true,
          settledFromBank: false,
        }).explain('executionStats'),
    },
    {
      name: 'expenditure_linked_paycheck_partial',
      run: () =>
        Expenditure.findOne({ linkedPaycheckId: sampleOid }).explain('executionStats'),
    },
    {
      name: 'expenditure_linked_recurring_bill_partial',
      run: () =>
        Expenditure.find({ user: sampleUserId, linkedRecurringBillId: sampleOid }).explain('executionStats'),
    },
    {
      name: 'card_tx_utilization_batch',
      run: () =>
        CardTransaction.find({
          user: sampleUserId,
          card: { $in: [sampleOid] },
          deletedAt: null,
        }).explain('executionStats'),
    },
    {
      name: 'loan_by_person',
      run: () =>
        Loan.find({ user: sampleUserId, person: sampleOid, deletedAt: null }).explain('executionStats'),
    },
    {
      name: 'person_list_sorted',
      run: () =>
        Person.find({ user: sampleUserId, deletedAt: null })
          .sort({ name: 1 })
          .explain('executionStats'),
    },
    {
      name: 'certificate_active_list',
      run: () =>
        Certificate.find({ user: sampleUserId, deletedAt: null })
          .sort({ startDate: -1 })
          .explain('executionStats'),
    },
  ];

  const results = [];
  for (const q of queries) {
    const raw = await q.run();
    results.push({ queryName: q.name, ...extractWinningPlanInfo(raw) });
  }
  return results;
}

async function safeDropIndex(collection, indexName) {
  try {
    await collection.dropIndex(indexName);
    return true;
  } catch (err) {
    if (err.code === 27 || err.codeName === 'IndexNotFound' || /index not found/i.test(err.message)) {
      return false;
    }
    throw err;
  }
}

/**
 * Safely prunes redundant and non-partial indexes without triggering MongoDB
 * IndexOptionsConflict (code 85).
 */
async function pruneRedundantIndexes() {
  const dropped = { expenditures: [], loans: [], people: [] };

  // 1. Ensure replacement compound indexes exist BEFORE dropping shadowed compound indexes
  await Expenditure.collection.createIndex({ user: 1, deletedAt: 1, date: -1, _id: -1 });
  await Loan.collection.createIndex({ user: 1, person: 1, deletedAt: 1 });
  await Loan.collection.createIndex({ user: 1, status: 1, deletedAt: 1 });
  await Loan.collection.createIndex({ user: 1, deletedAt: 1, createdAt: -1 });
  await Person.collection.createIndex({ user: 1, deletedAt: 1, name: 1 });

  // 2. Drop shadowed compound & low-cardinality single-field indexes
  for (const name of SHADOWED_EXPENDITURE_INDEXES) {
    if (await safeDropIndex(Expenditure.collection, name)) {
      dropped.expenditures.push(name);
    }
  }
  for (const name of SHADOWED_LOAN_INDEXES) {
    if (await safeDropIndex(Loan.collection, name)) {
      dropped.loans.push(name);
    }
  }
  for (const name of SHADOWED_PERSON_INDEXES) {
    if (await safeDropIndex(Person.collection, name)) {
      dropped.people.push(name);
    }
  }

  // 3. Drop non-partial linked*Id indexes BEFORE creating partial replacements (prevents code 85)
  const existingExpIndexes = await Expenditure.collection.indexes();
  const byName = new Map(existingExpIndexes.map((idx) => [idx.name, idx]));

  const partialTargetNames = [
    ...LINKED_ID_FIELDS.map((f) => `${f}_1`),
    'user_1_linkedRecurringBillId_1',
  ];

  for (const name of partialTargetNames) {
    const existing = byName.get(name);
    if (existing && !existing.partialFilterExpression) {
      if (await safeDropIndex(Expenditure.collection, name)) {
        dropped.expenditures.push(name);
      }
    }
  }

  // 4. Build current schema indexes (including partial linked*Id replacements)
  await Expenditure.createIndexes();
  await Loan.createIndexes();
  await Person.createIndexes();

  return { dropped };
}

/**
 * Rollback: drops partial linked*Id indexes first, then recreates legacy non-partial
 * and shadowed indexes on expenditures, loans, and people.
 */
async function rollbackPrunedIndexes() {
  const recreated = { expenditures: [], loans: [], people: [] };

  // 1. Drop partial linked*Id indexes first to prevent IndexOptionsConflict (code 85)
  const existingExpIndexes = await Expenditure.collection.indexes();
  const byName = new Map(existingExpIndexes.map((idx) => [idx.name, idx]));

  const partialTargetNames = [
    ...LINKED_ID_FIELDS.map((f) => `${f}_1`),
    'user_1_linkedRecurringBillId_1',
  ];

  for (const name of partialTargetNames) {
    const existing = byName.get(name);
    if (existing && existing.partialFilterExpression) {
      await safeDropIndex(Expenditure.collection, name);
    }
  }

  // 2. Recreate legacy non-partial linked*Id indexes
  for (const field of LINKED_ID_FIELDS) {
    await Expenditure.collection.createIndex({ [field]: 1 });
    recreated.expenditures.push(`${field}_1`);
  }
  await Expenditure.collection.createIndex({ user: 1, linkedRecurringBillId: 1 });
  recreated.expenditures.push('user_1_linkedRecurringBillId_1');

  // 3. Recreate legacy shadowed compound & low-cardinality indexes
  await Expenditure.collection.createIndex({ user: 1, date: -1, _id: -1 });
  await Expenditure.collection.createIndex({ user: 1, date: 1, _id: 1 });
  await Expenditure.collection.createIndex({ user: 1, deletedAt: 1 });
  await Expenditure.collection.createIndex({ paidWithCreditCard: 1 });
  await Expenditure.collection.createIndex({ settledFromBank: 1 });
  await Expenditure.collection.createIndex({ bridgeDirection: 1 });
  recreated.expenditures.push(...SHADOWED_EXPENDITURE_INDEXES);

  await Loan.collection.createIndex({ user: 1 });
  await Loan.collection.createIndex({ status: 1 });
  recreated.loans.push(...SHADOWED_LOAN_INDEXES);

  await Person.collection.createIndex({ user: 1 });
  recreated.people.push(...SHADOWED_PERSON_INDEXES);

  return { recreated };
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args.includes('--prune')
    ? 'prune'
    : args.includes('--rollback')
      ? 'rollback'
      : 'explain';

  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGO_URI is required to run pruneAndBenchmarkIndexes.js');
  }

  await mongoose.connect(uri);
  try {
    if (mode === 'explain') {
      const results = await runExplainBenchmarks();
      console.table(results);
    } else if (mode === 'prune') {
      const res = await pruneRedundantIndexes();
      console.log('Pruned redundant indexes:', JSON.stringify(res, null, 2));
    } else if (mode === 'rollback') {
      const res = await rollbackPrunedIndexes();
      console.log('Rolled back pruned indexes:', JSON.stringify(res, null, 2));
    }
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[pruneAndBenchmarkIndexes] Failed:', err);
    process.exit(1);
  });
}

module.exports = {
  runExplainBenchmarks,
  pruneRedundantIndexes,
  rollbackPrunedIndexes,
  LINKED_ID_FIELDS,
  SHADOWED_EXPENDITURE_INDEXES,
};
