// backend/scripts/backfillA2_4bPiastres.js
/**
 * Phase A2-4b (AUD2-DB-008):
 * Idempotent integer-piastre backfill, shadow-read divergence check, and snapshot rollback
 * across the 8 newly dual-written models.
 *
 * Usage:
 *   node backend/scripts/backfillA2_4bPiastres.js --dry-run
 *   node backend/scripts/backfillA2_4bPiastres.js --execute
 *   node backend/scripts/backfillA2_4bPiastres.js --check-divergence
 *   node backend/scripts/backfillA2_4bPiastres.js --rollback <snapshotPath>
 */
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const Budget = require('../models/Budget');
const Expenditure = require('../models/Expenditure');
const RecurringSuggestion = require('../models/RecurringSuggestion');
const Paycheck = require('../models/Paycheck');
const SalaryProfile = require('../models/SalaryProfile');
const CardTransaction = require('../models/CardTransaction');
const SocialInsurance = require('../models/SocialInsurance');
const TaxBracket = require('../models/TaxBracket');
const PiastreShadowMetric = require('../models/PiastreShadowMetric');
const { safeToPiastres } = require('../utils/piastreDualWrite');

function computeExpectedPiastresForDoc(modelName, doc) {
  const updates = {};
  const divergences = [];

  const checkScalar = (sourceVal, currentPiastres, targetField) => {
    if (sourceVal === undefined || sourceVal === null) return;
    const expected = safeToPiastres(sourceVal);
    const actual = Number.isFinite(Number(currentPiastres)) ? Number(currentPiastres) : 0;
    const delta = Math.abs(expected - actual);
    if (currentPiastres === undefined || currentPiastres === null || delta > 0) {
      updates[targetField] = expected;
      divergences.push({ fieldName: targetField, delta });
    }
  };

  switch (modelName) {
    case 'Budget':
      checkScalar(doc.amount, doc.amountInPiastres, 'amountInPiastres');
      break;
    case 'RecurringSuggestion':
      checkScalar(doc.amount, doc.amountInPiastres, 'amountInPiastres');
      break;
    case 'Expenditure':
      if (Array.isArray(doc.splits) && doc.splits.length > 0) {
        let changed = false;
        let maxDelta = 0;
        const nextSplits = doc.splits.map((s) => {
          if (!s || typeof s !== 'object') return s;
          const expected = safeToPiastres(s.amount);
          const actual = Number.isFinite(Number(s.amountInPiastres)) ? Number(s.amountInPiastres) : 0;
          const delta = Math.abs(expected - actual);
          if (s.amountInPiastres === undefined || s.amountInPiastres === null || delta > 0) {
            changed = true;
            maxDelta = Math.max(maxDelta, delta);
            return { ...s, amountInPiastres: expected };
          }
          return s;
        });
        if (changed) {
          updates.splits = nextSplits;
          divergences.push({ fieldName: 'splits.amountInPiastres', delta: maxDelta });
        }
      }
      break;
    case 'Paycheck':
      checkScalar(doc.martyrsFund, doc.martyrsFundInPiastres, 'martyrsFundInPiastres');
      checkScalar(doc.priorYtdGross, doc.priorYtdGrossInPiastres, 'priorYtdGrossInPiastres');
      checkScalar(doc.cumulativeYtdGross, doc.cumulativeYtdGrossInPiastres, 'cumulativeYtdGrossInPiastres');
      if (doc.taxDetails) {
        checkScalar(doc.taxDetails.taxableIncome, doc.taxDetails.taxableIncomeInPiastres, 'taxDetails.taxableIncomeInPiastres');
        checkScalar(doc.taxDetails.expectedTax, doc.taxDetails.expectedTaxInPiastres, 'taxDetails.expectedTaxInPiastres');
        checkScalar(doc.taxDetails.actualTax, doc.taxDetails.actualTaxInPiastres, 'taxDetails.actualTaxInPiastres');
      }
      if (doc.insuranceDetails) {
        checkScalar(doc.insuranceDetails.insurableIncome, doc.insuranceDetails.insurableIncomeInPiastres, 'insuranceDetails.insurableIncomeInPiastres');
        checkScalar(doc.insuranceDetails.expectedEmployeeShare, doc.insuranceDetails.expectedEmployeeShareInPiastres, 'insuranceDetails.expectedEmployeeShareInPiastres');
        checkScalar(doc.insuranceDetails.actualEmployeeShare, doc.insuranceDetails.actualEmployeeShareInPiastres, 'insuranceDetails.actualEmployeeShareInPiastres');
        checkScalar(doc.insuranceDetails.expectedEmployerShare, doc.insuranceDetails.expectedEmployerShareInPiastres, 'insuranceDetails.expectedEmployerShareInPiastres');
        checkScalar(doc.insuranceDetails.actualEmployerShare, doc.insuranceDetails.actualEmployerShareInPiastres, 'insuranceDetails.actualEmployerShareInPiastres');
      }
      if (Array.isArray(doc.components) && doc.components.length > 0) {
        let changed = false;
        let maxDelta = 0;
        const nextComponents = doc.components.map((c) => {
          if (!c || typeof c !== 'object') return c;
          const expected = safeToPiastres(c.value);
          const actual = Number.isFinite(Number(c.valueInPiastres)) ? Number(c.valueInPiastres) : 0;
          const delta = Math.abs(expected - actual);
          if (c.valueInPiastres === undefined || c.valueInPiastres === null || delta > 0) {
            changed = true;
            maxDelta = Math.max(maxDelta, delta);
            return { ...c, valueInPiastres: expected };
          }
          return c;
        });
        if (changed) {
          updates.components = nextComponents;
          divergences.push({ fieldName: 'components.valueInPiastres', delta: maxDelta });
        }
      }
      break;
    case 'SalaryProfile':
      if (Array.isArray(doc.components) && doc.components.length > 0) {
        let changed = false;
        let maxDelta = 0;
        const nextComponents = doc.components.map((c) => {
          if (!c || typeof c !== 'object') return c;
          const expected = c.type === 'percentage' ? 0 : safeToPiastres(c.value);
          const actual = Number.isFinite(Number(c.valueInPiastres)) ? Number(c.valueInPiastres) : 0;
          const delta = Math.abs(expected - actual);
          if (c.valueInPiastres === undefined || c.valueInPiastres === null || delta > 0) {
            changed = true;
            maxDelta = Math.max(maxDelta, delta);
            return { ...c, valueInPiastres: expected };
          }
          return c;
        });
        if (changed) {
          updates.components = nextComponents;
          divergences.push({ fieldName: 'components.valueInPiastres', delta: maxDelta });
        }
      }
      break;
    case 'CardTransaction':
      checkScalar(doc.amount, doc.amountInPiastres, 'amountInPiastres');
      checkScalar(doc.paidAmount, doc.paidAmountInPiastres, 'paidAmountInPiastres');
      if (doc.installmentDetails) {
        checkScalar(doc.installmentDetails.monthlyPrincipal, doc.installmentDetails.monthlyPrincipalInPiastres, 'installmentDetails.monthlyPrincipalInPiastres');
        checkScalar(doc.installmentDetails.interest, doc.installmentDetails.interestInPiastres, 'installmentDetails.interestInPiastres');
      }
      break;
    case 'SocialInsurance':
      checkScalar(doc.maxInsurableIncome, doc.maxInsurableIncomeInPiastres, 'maxInsurableIncomeInPiastres');
      checkScalar(doc.minInsurableIncome, doc.minInsurableIncomeInPiastres, 'minInsurableIncomeInPiastres');
      checkScalar(doc.registeredIncome, doc.registeredIncomeInPiastres, 'registeredIncomeInPiastres');
      break;
    case 'TaxBracket':
      checkScalar(doc.personalExemption, doc.personalExemptionInPiastres, 'personalExemptionInPiastres');
      if (Array.isArray(doc.brackets) && doc.brackets.length > 0) {
        let changed = false;
        let maxDelta = 0;
        const nextBrackets = doc.brackets.map((b) => {
          if (!b || typeof b !== 'object') return b;
          const expFrom = safeToPiastres(b.from);
          const expTo = safeToPiastres(b.to);
          const actFrom = Number.isFinite(Number(b.fromInPiastres)) ? Number(b.fromInPiastres) : 0;
          const actTo = Number.isFinite(Number(b.toInPiastres)) ? Number(b.toInPiastres) : 0;
          const dFrom = Math.abs(expFrom - actFrom);
          const dTo = Math.abs(expTo - actTo);
          if (b.fromInPiastres === undefined || b.toInPiastres === undefined || dFrom > 0 || dTo > 0) {
            changed = true;
            maxDelta = Math.max(maxDelta, dFrom, dTo);
            return { ...b, fromInPiastres: expFrom, toInPiastres: expTo };
          }
          return b;
        });
        if (changed) {
          updates.brackets = nextBrackets;
          divergences.push({ fieldName: 'brackets.boundsInPiastres', delta: maxDelta });
        }
      }
      break;
    default:
      break;
  }

  return { updates, divergences };
}

const TARGET_MODELS = [
  { name: 'Budget', model: Budget },
  { name: 'Expenditure', model: Expenditure },
  { name: 'RecurringSuggestion', model: RecurringSuggestion },
  { name: 'Paycheck', model: Paycheck },
  { name: 'SalaryProfile', model: SalaryProfile },
  { name: 'CardTransaction', model: CardTransaction },
  { name: 'SocialInsurance', model: SocialInsurance },
  { name: 'TaxBracket', model: TaxBracket },
];

async function runPiastreBackfill({ execute = false, recordMetrics = true, snapshotDir = null } = {}) {
  const summary = {
    mode: execute ? 'execute' : 'dry-run',
    models: {},
    snapshotPath: null,
  };
  const snapshotPayload = { createdAt: new Date().toISOString(), collections: {} };

  for (const { name, model } of TARGET_MODELS) {
    const docs = await model.collection.find({}).toArray();
    const bulkOps = [];
    const fieldStats = new Map();
    const originals = [];

    for (const doc of docs) {
      const { updates, divergences } = computeExpectedPiastresForDoc(name, doc);
      if (Object.keys(updates).length > 0) {
        const beforeFields = {};
        for (const k of Object.keys(updates)) {
          const parts = k.split('.');
          const prevVal = parts.length === 2 ? doc[parts[0]]?.[parts[1]] : doc[k];
          beforeFields[k] = prevVal === undefined ? '__UNSET__' : prevVal;
        }
        originals.push({ _id: doc._id.toString(), beforeFields });
        bulkOps.push({
          updateOne: {
            filter: { _id: doc._id },
            update: { $set: updates },
          },
        });
      }

      for (const { fieldName, delta } of divergences) {
        const entry = fieldStats.get(fieldName) || { divergenceCount: 0, maxDeltaPiastres: 0 };
        entry.divergenceCount += 1;
        entry.maxDeltaPiastres = Math.max(entry.maxDeltaPiastres, delta);
        fieldStats.set(fieldName, entry);
      }
    }

    if (recordMetrics && fieldStats.size > 0) {
      const metricOps = [];
      for (const [fieldName, stat] of fieldStats.entries()) {
        metricOps.push({
          updateOne: {
            filter: { modelName: name, fieldName },
            update: {
              $set: {
                checkedCount: docs.length,
                divergenceCount: stat.divergenceCount,
                maxDeltaPiastres: stat.maxDeltaPiastres,
                lastCheckedAt: new Date(),
              },
            },
            upsert: true,
          },
        });
      }
      await PiastreShadowMetric.bulkWrite(metricOps);
    }

    if (execute && bulkOps.length > 0) {
      snapshotPayload.collections[model.collection.collectionName] = originals;
      await model.collection.bulkWrite(bulkOps, { ordered: false });
    }

    summary.models[name] = {
      scanned: docs.length,
      toUpdate: bulkOps.length,
      divergentFields: Object.fromEntries(fieldStats.entries()),
    };
  }

  if (execute && Object.keys(snapshotPayload.collections).length > 0) {
    const dir = snapshotDir || path.resolve(__dirname, '../.snapshots');
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, `a2-4b-piastres-snapshot-${Date.now()}.json`);
    fs.writeFileSync(filePath, JSON.stringify(snapshotPayload, null, 2), 'utf8');
    summary.snapshotPath = filePath;
  }

  return summary;
}

async function rollbackPiastreBackfill(snapshotPath) {
  if (!snapshotPath || !fs.existsSync(snapshotPath)) {
    throw new Error(`Snapshot file not found: ${snapshotPath}`);
  }
  const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
  const restored = {};

  for (const [collName, records] of Object.entries(snapshot.collections || {})) {
    const coll = mongoose.connection.db.collection(collName);
    const bulkOps = records.map(({ _id, beforeFields }) => {
      const $set = {};
      const $unset = {};
      for (const [k, v] of Object.entries(beforeFields)) {
        if (v === undefined || v === '__UNSET__') {
          $unset[k] = '';
        } else {
          $set[k] = v;
        }
      }
      const update = {};
      if (Object.keys($set).length > 0) update.$set = $set;
      if (Object.keys($unset).length > 0) update.$unset = $unset;
      return {
        updateOne: {
          filter: { _id: new mongoose.Types.ObjectId(_id) },
          update,
        },
      };
    });
    if (bulkOps.length > 0) {
      await coll.bulkWrite(bulkOps, { ordered: false });
    }
    restored[collName] = bulkOps.length;
  }

  return { restored };
}

async function main() {
  const args = process.argv.slice(2);
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGO_URI is required to run backfillA2_4bPiastres.js');
  }

  await mongoose.connect(uri);
  try {
    const rollbackIdx = args.indexOf('--rollback');
    if (rollbackIdx !== -1) {
      const snapshotPath = args[rollbackIdx + 1];
      const res = await rollbackPiastreBackfill(snapshotPath);
      console.log('Rollback complete:', JSON.stringify(res, null, 2));
      return;
    }

    const execute = args.includes('--execute');
    const summary = await runPiastreBackfill({ execute, recordMetrics: true });
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[backfillA2_4bPiastres] Failed:', err);
    process.exit(1);
  });
}

module.exports = {
  computeExpectedPiastresForDoc,
  runPiastreBackfill,
  rollbackPiastreBackfill,
};
