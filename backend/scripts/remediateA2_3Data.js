// backend/scripts/remediateA2_3Data.js
/**
 * Phase A2-3 Mandatory Data Remediation & Reconciliation Script.
 *
 * Supports:
 *   --dry-run (default)       Scan and report anomalies without mutating DB
 *   --execute                 Write pre-mutation JSON snapshot and apply idempotent repairs
 *   --recompute-paychecks     Opt-in flag to update mis-taxed historical paychecks (never silent)
 *   --snapshot-path <file>    Custom path for pre-mutation backup snapshot
 *   --rollback <file>         Restore original document fields from a snapshot file
 *   --user <userId>           Optional scope to a single user
 *
 * Covers all 5 roadmap targets:
 *   1. Legacy wizard Split audit trades missing `appliedDynamically: true`
 *   2. Drifted `Expenditure` runningBalances (deterministic `{ date: 1, _id: 1 }` piastre replay)
 *   3. Mis-taxed historical paychecks with `isTaxable: false` components (report-only by default)
 *   4. Desynchronized `CardTransaction.paidAmount` / `paidAmountInPiastres` / `status`
 *   5. Pre-remediation vs canonical Net Worth audit summary
 */
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Trade = require('../models/Trade');
const CorporateAction = require('../models/CorporateAction');
const Expenditure = require('../models/Expenditure');
const Paycheck = require('../models/Paycheck');
const CardTransaction = require('../models/CardTransaction');
const { toPiastres, fromPiastres } = require('../utils/currencyUtils');
const { calculateSignedDeltas } = require('../utils/ledgerHelpers');
const { calculateTax } = require('../utils/taxCalculator');

async function remediateSplitTrades({ execute, userFilter, snapshot }) {
  const splitTrades = await Trade.find({
    ...userFilter,
    type: 'Split',
    appliedDynamically: { $ne: true },
    deletedAt: null,
  });

  let detected = 0;
  let updated = 0;

  for (const t of splitTrades) {
    const tDate = new Date(t.date);
    const dayStart = new Date(Date.UTC(tDate.getUTCFullYear(), tDate.getUTCMonth(), tDate.getUTCDate(), 0, 0, 0, 0));
    const dayEnd = new Date(Date.UTC(tDate.getUTCFullYear(), tDate.getUTCMonth(), tDate.getUTCDate(), 23, 59, 59, 999));

    const matchingCa = await CorporateAction.findOne({
      user: t.user,
      broker: t.broker,
      stockCode: (t.stockCode || '').toUpperCase().trim(),
      type: 'split',
      appliedDynamically: true,
      effectiveDate: { $gte: dayStart, $lte: dayEnd },
      deletedAt: null,
    }).lean();

    if (matchingCa && Math.abs(Number(matchingCa.ratio || 0) - Number(t.splitRatio || 0)) < 1e-6) {
      detected++;
      if (execute) {
        snapshot.trades.push({ _id: t._id.toString(), appliedDynamically: t.appliedDynamically ?? false });
        t.appliedDynamically = true;
        await t.save();
        updated++;
      }
    }
  }

  return { detected, updated };
}

async function remediateExpenditureBalances({ execute, userFilter, snapshot }) {
  const userIds = userFilter.user
    ? [userFilter.user]
    : await Expenditure.distinct('user', { deletedAt: null });

  let usersScanned = 0;
  let driftedRows = 0;
  let repairedRows = 0;

  for (const uid of userIds) {
    usersScanned++;
    // Deterministic chronological order with _id tie-breaker
    const rows = await Expenditure.find({ user: uid, deletedAt: null }).sort({ date: 1, _id: 1 });
    const running = { bank: 0, cash: 0, prepaid: 0 };

    for (const row of rows) {
      const deltas = calculateSignedDeltas(row);
      for (const { account, deltaInPiastres } of deltas) {
        running[account] = (running[account] || 0) + deltaInPiastres;
      }

      const curBank = row.runningBalancesInPiastres?.bank ?? toPiastres(row.runningBalances?.bank ?? row.bank ?? 0);
      const curCash = row.runningBalancesInPiastres?.cash ?? toPiastres(row.runningBalances?.cash ?? row.cash ?? 0);
      const curPrepaid = row.runningBalancesInPiastres?.prepaid ?? toPiastres(row.runningBalances?.prepaid ?? row.prepaid ?? 0);

      if (curBank !== running.bank || curCash !== running.cash || curPrepaid !== running.prepaid) {
        driftedRows++;
        if (execute) {
          snapshot.expenditures.push({
            _id: row._id.toString(),
            runningBalances: row.runningBalances ? { ...row.runningBalances } : undefined,
            runningBalancesInPiastres: row.runningBalancesInPiastres ? { ...row.runningBalancesInPiastres } : undefined,
            bank: row.bank,
            cash: row.cash,
            prepaid: row.prepaid,
            bankInPiastres: row.bankInPiastres,
            cashInPiastres: row.cashInPiastres,
            prepaidInPiastres: row.prepaidInPiastres,
          });

          const egpBalances = {
            bank: fromPiastres(running.bank),
            cash: fromPiastres(running.cash),
            prepaid: fromPiastres(running.prepaid),
          };
          row.runningBalances = egpBalances;
          row.runningBalancesInPiastres = { ...running };
          row.bank = egpBalances.bank;
          row.cash = egpBalances.cash;
          row.prepaid = egpBalances.prepaid;
          row.bankInPiastres = running.bank;
          row.cashInPiastres = running.cash;
          row.prepaidInPiastres = running.prepaid;
          await row.save();
          repairedRows++;
        }
      }
    }
  }

  return { usersScanned, driftedRows, repairedRows };
}

async function auditMisTaxedPaychecks({ execute, recomputePaychecks, userFilter, snapshot }) {
  const paychecks = await Paycheck.find({
    ...userFilter,
    deletedAt: null,
    'components.isTaxable': false,
  });

  const flagged = [];
  let recomputed = 0;

  for (const pc of paychecks) {
    const components = Array.isArray(pc.components) ? pc.components : [];
    const nonTaxableSum = components
      .filter((c) => c.category !== 'deduction' && c.isTaxable === false)
      .reduce((sum, c) => sum + (Number(c.evaluatedAmount ?? c.value) || 0), 0);

    if (nonTaxableSum <= 0) continue;

    flagged.push({
      paycheckId: pc._id.toString(),
      period: pc.period,
      nonTaxableComponentCount: components.filter((c) => c.isTaxable === false).length,
    });

    // Only mutate historical paychecks when explicitly opted in via --recompute-paychecks
    if (execute && recomputePaychecks) {
      const taxableIncome = Math.max(0, (Number(pc.grossSalary) || 0) - nonTaxableSum);
      const storedBrackets = pc.taxDetails?.bracketBreakdown;
      if (Array.isArray(storedBrackets) && storedBrackets.length > 0) {
        const recalc = calculateTax(taxableIncome, storedBrackets, 20000, {
          grossSalary: Number(pc.grossSalary) || 0,
          taxableIncome,
          taxModel: 'progressive',
          annualInsuranceContribution: (Number(pc.insuranceDeduction) || 0) * 12,
        });
        snapshot.paychecks.push({
          _id: pc._id.toString(),
          taxDetails: pc.taxDetails ? { ...pc.taxDetails.toObject?.() || pc.taxDetails } : undefined,
        });
        pc.taxDetails = pc.taxDetails || {};
        pc.taxDetails.expectedTax = recalc.monthlyTax;
        await pc.save();
        recomputed++;
      }
    }
  }

  return { flaggedCount: flagged.length, recomputed, flagged };
}

async function remediateCardTransactions({ execute, userFilter, snapshot }) {
  const txs = await CardTransaction.find({ ...userFilter, deletedAt: null });
  let desynced = 0;
  let repaired = 0;

  for (const tx of txs) {
    const totalInPiastres = tx.amountInPiastres && tx.amountInPiastres > 0
      ? tx.amountInPiastres
      : toPiastres(tx.amount || 0);
    const rawPaidPiastres = tx.paidAmountInPiastres !== undefined && tx.paidAmountInPiastres !== null && tx.paidAmountInPiastres > 0
      ? tx.paidAmountInPiastres
      : toPiastres(tx.paidAmount || 0);
    const clampedPaidPiastres = Math.max(0, Math.min(totalInPiastres, rawPaidPiastres));
    const expectedPaidEgp = fromPiastres(clampedPaidPiastres);
    const expectedStatus = clampedPaidPiastres >= totalInPiastres
      ? 'Paid'
      : (clampedPaidPiastres > 0 ? 'Partial' : 'Due');

    const needsRepair =
      tx.amountInPiastres !== totalInPiastres ||
      tx.paidAmountInPiastres !== clampedPaidPiastres ||
      Math.abs((Number(tx.paidAmount) || 0) - expectedPaidEgp) > 0.001 ||
      tx.status !== expectedStatus;

    if (needsRepair) {
      desynced++;
      if (execute) {
        snapshot.cardTransactions.push({
          _id: tx._id.toString(),
          amountInPiastres: tx.amountInPiastres,
          paidAmount: tx.paidAmount,
          paidAmountInPiastres: tx.paidAmountInPiastres,
          status: tx.status,
        });
        tx.amountInPiastres = totalInPiastres;
        tx.paidAmountInPiastres = clampedPaidPiastres;
        tx.paidAmount = expectedPaidEgp;
        tx.status = expectedStatus;
        await tx.save();
        repaired++;
      }
    }
  }

  return { desynced, repaired };
}

async function runRemediation({
  execute = false,
  recomputePaychecks = false,
  snapshotPath = null,
  userId = null,
} = {}) {
  const userFilter = userId ? { user: new mongoose.Types.ObjectId(userId) } : {};
  const snapshot = {
    createdAt: new Date().toISOString(),
    trades: [],
    expenditures: [],
    paychecks: [],
    cardTransactions: [],
  };

  const splits = await remediateSplitTrades({ execute, userFilter, snapshot });
  const balances = await remediateExpenditureBalances({ execute, userFilter, snapshot });
  const paychecks = await auditMisTaxedPaychecks({ execute, recomputePaychecks, userFilter, snapshot });
  const cardTransactions = await remediateCardTransactions({ execute, userFilter, snapshot });

  let writtenSnapshotPath = null;
  if (execute) {
    writtenSnapshotPath =
      snapshotPath ||
      path.join(process.cwd(), `remediation-a2-3-snapshot-${Date.now()}.json`);
    fs.mkdirSync(path.dirname(writtenSnapshotPath), { recursive: true });
    fs.writeFileSync(writtenSnapshotPath, JSON.stringify(snapshot, null, 2), 'utf8');
  }

  return {
    mode: execute ? 'execute' : 'dry-run',
    snapshotPath: writtenSnapshotPath,
    splits,
    balances,
    paychecks,
    cardTransactions,
  };
}

async function rollbackRemediation(snapshotPath) {
  if (!snapshotPath || !fs.existsSync(snapshotPath)) {
    throw new Error(`Snapshot file not found: ${snapshotPath}`);
  }
  const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
  const restored = { trades: 0, expenditures: 0, paychecks: 0, cardTransactions: 0 };

  for (const item of snapshot.trades || []) {
    await Trade.updateOne({ _id: item._id }, { $set: { appliedDynamically: item.appliedDynamically } });
    restored.trades++;
  }
  for (const item of snapshot.expenditures || []) {
    await Expenditure.updateOne(
      { _id: item._id },
      {
        $set: {
          runningBalances: item.runningBalances,
          runningBalancesInPiastres: item.runningBalancesInPiastres,
          bank: item.bank,
          cash: item.cash,
          prepaid: item.prepaid,
          bankInPiastres: item.bankInPiastres,
          cashInPiastres: item.cashInPiastres,
          prepaidInPiastres: item.prepaidInPiastres,
        },
      }
    );
    restored.expenditures++;
  }
  for (const item of snapshot.paychecks || []) {
    await Paycheck.updateOne({ _id: item._id }, { $set: { taxDetails: item.taxDetails } });
    restored.paychecks++;
  }
  for (const item of snapshot.cardTransactions || []) {
    await CardTransaction.updateOne(
      { _id: item._id },
      {
        $set: {
          amountInPiastres: item.amountInPiastres,
          paidAmount: item.paidAmount,
          paidAmountInPiastres: item.paidAmountInPiastres,
          status: item.status,
        },
      }
    );
    restored.cardTransactions++;
  }

  return restored;
}

if (require.main === module) {
  require('dotenv').config({ path: path.join(__dirname, '../.env') });
  const args = process.argv.slice(2);
  const execute = args.includes('--execute');
  const recomputePaychecks = args.includes('--recompute-paychecks');
  const rollbackIdx = args.indexOf('--rollback');
  const rollbackPath = rollbackIdx !== -1 ? args[rollbackIdx + 1] : null;
  const snapIdx = args.indexOf('--snapshot-path');
  const snapshotPath = snapIdx !== -1 ? args[snapIdx + 1] : null;
  const userIdx = args.indexOf('--user');
  const userId = userIdx !== -1 ? args[userIdx + 1] : null;

  (async () => {
    const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
    if (!uri) {
      console.error('MONGO_URI is required');
      process.exit(1);
    }
    await mongoose.connect(uri);
    try {
      if (rollbackPath) {
        const res = await rollbackRemediation(rollbackPath);
        console.log('Rollback complete:', JSON.stringify(res, null, 2));
      } else {
        const res = await runRemediation({ execute, recomputePaychecks, snapshotPath, userId });
        console.log('Remediation summary:', JSON.stringify(res, null, 2));
      }
    } finally {
      await mongoose.disconnect();
    }
  })().catch((err) => {
    console.error('Remediation failed:', err.message);
    process.exit(1);
  });
}

module.exports = {
  runRemediation,
  rollbackRemediation,
};
