// backend/services/netWorthSnapshotService.js
const mongoose = require('mongoose');
const NetWorthSnapshot = require('../models/NetWorthSnapshot');
const User = require('../models/User');
const { computeCanonicalNetWorth } = require('./netWorthService');
const { toPiastres, fromPiastres } = require('../utils/currencyUtils');
const { logger } = require('../utils/logger');

const RANGE_DAYS = {
  '30d': 30,
  '90d': 90,
  '1y': 365,
  all: null,
};

const toUtcDateKey = (dateInput = new Date()) => {
  const d = new Date(dateInput);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const GRANULAR_ASSET_KEYS = [
  'equities',
  'mutualFunds',
  'certificates',
  'gold',
  'realEstate',
  'forex',
  'liquidCash',
  'receivables',
];

/**
 * Classifies a NetWorthSnapshot document into its canonical allocation mode (R7-1):
 * - 'granular_8': has all 8 finite asset buckets in `allocationInPiastres`
 * - 'coarse_3': legacy snapshot with finite coarse 3-bucket totals (never fabricated into 8-way splits)
 * - 'missing': lacks both granular and coarse allocation fields
 */
function classifySnapshotAllocationMode(snap) {
  if (!snap || typeof snap !== 'object') return 'missing';

  const alloc = snap.allocationInPiastres;
  if (
    alloc &&
    typeof alloc === 'object' &&
    GRANULAR_ASSET_KEYS.every((k) => typeof alloc[k] === 'number' && Number.isFinite(alloc[k]))
  ) {
    return 'granular_8';
  }

  const hasCoarsePiastres =
    typeof snap.liquidAssetsInPiastres === 'number' &&
    Number.isFinite(snap.liquidAssetsInPiastres) &&
    typeof snap.investedAssetsInPiastres === 'number' &&
    Number.isFinite(snap.investedAssetsInPiastres) &&
    typeof snap.lendingReceivablesInPiastres === 'number' &&
    Number.isFinite(snap.lendingReceivablesInPiastres);

  const hasCoarseDecimal =
    typeof snap.liquidAssets === 'number' &&
    Number.isFinite(snap.liquidAssets) &&
    typeof snap.investedAssets === 'number' &&
    Number.isFinite(snap.investedAssets) &&
    typeof snap.lendingReceivables === 'number' &&
    Number.isFinite(snap.lendingReceivables);

  if (hasCoarsePiastres || hasCoarseDecimal) {
    return 'coarse_3';
  }

  return 'missing';
}

/**
 * Closed 8->3 down-aggregation from granular asset buckets to legacy 3 coarse buckets (ADR-03).
 */
function downAggregateGranularToCoarse(allocationInPiastres) {
  return {
    liquidAssetsInPiastres: Math.round(allocationInPiastres.liquidCash),
    investedAssetsInPiastres: Math.round(
      allocationInPiastres.equities +
        allocationInPiastres.mutualFunds +
        allocationInPiastres.certificates +
        allocationInPiastres.gold +
        allocationInPiastres.realEstate +
        allocationInPiastres.forex
    ),
    lendingReceivablesInPiastres: Math.round(allocationInPiastres.receivables),
  };
}

/**
 * Computes and atomically upserts a single user's canonical Net Worth snapshot for a UTC day.
 * Idempotent: running twice on the same UTC date updates the single (user, snapshotDate) record.
 */
async function captureNetWorthSnapshot(userId, asOfDate = new Date()) {
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const snapshotDate = toUtcDateKey(asOfDate);
  const nw = await computeCanonicalNetWorth(userObjectId);

  const liquidAssetsInPiastres = Number.isFinite(nw.allocationInPiastres?.liquidCash)
    ? Math.round(nw.allocationInPiastres.liquidCash)
    : toPiastres(nw.totalLiquidAssets || 0);
  const investedAssetsInPiastres = toPiastres(nw.investedMarketValue || 0);
  const lendingReceivablesInPiastres = Number.isFinite(nw.allocationInPiastres?.receivables)
    ? Math.round(nw.allocationInPiastres.receivables)
    : toPiastres(nw.lendingReceivables || 0);
  const liabilitiesInPiastres = toPiastres(nw.totalLiabilities || 0);

  // Build exact 8-bucket allocationInPiastres so sum(8 asset buckets) === totalAssetsInPiastres
  const allocationInPiastres = nw.allocationInPiastres
    ? {
        equities: Math.round(nw.allocationInPiastres.equities || 0),
        mutualFunds: Math.round(nw.allocationInPiastres.mutualFunds || 0),
        certificates: Math.round(nw.allocationInPiastres.certificates || 0),
        gold: Math.round(nw.allocationInPiastres.gold || 0),
        realEstate: Math.round(nw.allocationInPiastres.realEstate || 0),
        forex: Math.round(nw.allocationInPiastres.forex || 0),
        liquidCash: liquidAssetsInPiastres,
        receivables: lendingReceivablesInPiastres,
      }
    : {
        equities: toPiastres(nw.assetAllocation?.equities || 0),
        mutualFunds: toPiastres(nw.assetAllocation?.mutualFunds || 0),
        certificates: toPiastres(nw.assetAllocation?.certificates || 0),
        gold: toPiastres(nw.assetAllocation?.gold || 0),
        realEstate: toPiastres(nw.assetAllocation?.realEstate || 0),
        forex: toPiastres(nw.assetAllocation?.forex || 0),
        liquidCash: liquidAssetsInPiastres,
        receivables: lendingReceivablesInPiastres,
      };

  const canonicalInvestedInPiastres =
    allocationInPiastres.equities +
    allocationInPiastres.mutualFunds +
    allocationInPiastres.certificates +
    allocationInPiastres.gold +
    allocationInPiastres.realEstate +
    allocationInPiastres.forex;
  const resolvedInvestedInPiastres =
    canonicalInvestedInPiastres !== 0 || investedAssetsInPiastres === 0
      ? canonicalInvestedInPiastres
      : investedAssetsInPiastres;
  const totalAssetsInPiastres =
    liquidAssetsInPiastres + resolvedInvestedInPiastres + lendingReceivablesInPiastres;
  const netWorthInPiastres = Number.isFinite(nw.netWorthInPiastres)
    ? Math.round(nw.netWorthInPiastres)
    : totalAssetsInPiastres - liabilitiesInPiastres;

  const doc = await NetWorthSnapshot.findOneAndUpdate(
    { user: userObjectId, snapshotDate },
    {
      $set: {
        netWorth: fromPiastres(netWorthInPiastres),
        netWorthInPiastres,
        liquidAssets: fromPiastres(liquidAssetsInPiastres),
        liquidAssetsInPiastres,
        investedAssets: fromPiastres(resolvedInvestedInPiastres),
        investedAssetsInPiastres: resolvedInvestedInPiastres,
        lendingReceivables: fromPiastres(lendingReceivablesInPiastres),
        lendingReceivablesInPiastres,
        liabilities: fromPiastres(liabilitiesInPiastres),
        liabilitiesInPiastres,
        allocationInPiastres,
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  ).lean();

  return doc;
}

/**
 * Daily cron step: captures today's Net Worth snapshot for all active users with per-user isolation.
 */
async function runDailyNetWorthSnapshots(asOfDate = new Date()) {
  const snapshotDate = toUtcDateKey(asOfDate);
  const users = await User.find({
    isActive: { $ne: false },
    $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
  })
    .select('_id')
    .lean();

  let processedCount = 0;
  let errorCount = 0;

  for (const u of users) {
    try {
      await captureNetWorthSnapshot(u._id, asOfDate);
      processedCount += 1;
    } catch (err) {
      errorCount += 1;
      logger.error(
        { module: 'netWorthSnapshotService', err, snapshotDate },
        'Failed to capture daily NetWorthSnapshot for user'
      );
    }
  }

  logger.info(
    { module: 'netWorthSnapshotService', snapshotDate, processedCount, errorCount },
    'Completed daily NetWorthSnapshot run'
  );

  return { processedCount, errorCount, snapshotDate };
}

/**
 * Returns chronological Net Worth snapshots for a user over the requested range (`30d|90d|1y|all`),
 * auto-upserting today's snapshot if missing (non-blocking on transient capture errors).
 */
async function getNetWorthHistory(userId, range = '90d', now = new Date()) {
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const normalizedRange = Object.prototype.hasOwnProperty.call(RANGE_DAYS, range) ? range : '90d';

  try {
    await captureNetWorthSnapshot(userObjectId, now);
  } catch (err) {
    logger.warn(
      { module: 'netWorthSnapshotService', err },
      'On-demand NetWorthSnapshot capture failed; serving existing history'
    );
  }

  const query = { user: userObjectId };
  const daysBack = RANGE_DAYS[normalizedRange];
  if (daysBack !== null) {
    const cutoff = new Date(now.getTime() - daysBack * 24 * 60 * 60 * 1000);
    query.snapshotDate = { $gte: toUtcDateKey(cutoff) };
  }

  const snapshots = await NetWorthSnapshot.find(query)
    .sort({ snapshotDate: 1 })
    .select(
      'snapshotDate netWorth netWorthInPiastres liquidAssets investedAssets lendingReceivables liabilities'
    )
    .lean();

  if (snapshots.length === 0) {
    return {
      range: normalizedRange,
      snapshots: [],
      summary: {
        startNetWorth: 0,
        latestNetWorth: 0,
        changeEgp: 0,
        changePct: 0,
      },
    };
  }

  const first = snapshots[0];
  const last = snapshots[snapshots.length - 1];
  const startPiastres = Number.isFinite(first.netWorthInPiastres)
    ? first.netWorthInPiastres
    : toPiastres(first.netWorth || 0);
  const latestPiastres = Number.isFinite(last.netWorthInPiastres)
    ? last.netWorthInPiastres
    : toPiastres(last.netWorth || 0);
  const changePiastres = latestPiastres - startPiastres;
  const startNetWorth = fromPiastres(startPiastres);
  const latestNetWorth = fromPiastres(latestPiastres);
  const changeEgp = fromPiastres(changePiastres);
  const changePct =
    startPiastres !== 0 ? Number(((changePiastres / Math.abs(startPiastres)) * 100).toFixed(2)) : 0;

  return {
    range: normalizedRange,
    snapshots,
    summary: {
      startNetWorth,
      latestNetWorth,
      changeEgp,
      changePct,
    },
  };
}

/**
 * Returns chronological Net Worth snapshots with explicit `allocationMode` ('granular_8' | 'coarse_3' | 'missing'),
 * closed 8->3 down-aggregation for continuous 3-bucket timelines, and `granularStartDate` (R7-1).
 */
async function getNetWorthBreakdown(userId, range = '90d', now = new Date(), { skipCapture = false } = {}) {
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const normalizedRange = Object.prototype.hasOwnProperty.call(RANGE_DAYS, range) ? range : '90d';

  if (!skipCapture) {
    try {
      await captureNetWorthSnapshot(userObjectId, now);
    } catch (err) {
      logger.warn(
        { module: 'netWorthSnapshotService', err },
        'On-demand NetWorthSnapshot capture failed; serving existing breakdown'
      );
    }
  }

  const query = { user: userObjectId };
  const daysBack = RANGE_DAYS[normalizedRange];
  if (daysBack !== null) {
    const cutoff = new Date(now.getTime() - daysBack * 24 * 60 * 60 * 1000);
    query.snapshotDate = { $gte: toUtcDateKey(cutoff) };
  }

  const docs = await NetWorthSnapshot.find(query)
    .sort({ snapshotDate: 1 })
    .select(
      'snapshotDate netWorth netWorthInPiastres liquidAssets liquidAssetsInPiastres investedAssets investedAssetsInPiastres lendingReceivables lendingReceivablesInPiastres liabilities liabilitiesInPiastres allocationInPiastres'
    )
    .lean();

  let granularStartDate = null;
  const snapshots = docs.map((snap) => {
    const allocationMode = classifySnapshotAllocationMode(snap);
    if (allocationMode === 'granular_8' && granularStartDate === null) {
      granularStartDate = snap.snapshotDate;
    }

    const liabilitiesInPiastres = Number.isFinite(snap.liabilitiesInPiastres)
      ? Math.round(snap.liabilitiesInPiastres)
      : toPiastres(snap.liabilities || 0);
    const netWorthInPiastres = Number.isFinite(snap.netWorthInPiastres)
      ? Math.round(snap.netWorthInPiastres)
      : toPiastres(snap.netWorth || 0);

    let allocationInPiastres = null;
    let coarseInPiastres = null;
    let totalAssetsInPiastres = netWorthInPiastres + liabilitiesInPiastres;

    if (allocationMode === 'granular_8') {
      allocationInPiastres = {
        equities: Math.round(snap.allocationInPiastres.equities),
        mutualFunds: Math.round(snap.allocationInPiastres.mutualFunds),
        certificates: Math.round(snap.allocationInPiastres.certificates),
        gold: Math.round(snap.allocationInPiastres.gold),
        realEstate: Math.round(snap.allocationInPiastres.realEstate),
        forex: Math.round(snap.allocationInPiastres.forex),
        liquidCash: Math.round(snap.allocationInPiastres.liquidCash),
        receivables: Math.round(snap.allocationInPiastres.receivables),
      };
      coarseInPiastres = downAggregateGranularToCoarse(allocationInPiastres);
      totalAssetsInPiastres =
        coarseInPiastres.liquidAssetsInPiastres +
        coarseInPiastres.investedAssetsInPiastres +
        coarseInPiastres.lendingReceivablesInPiastres;
    } else if (allocationMode === 'coarse_3') {
      const liquid = Number.isFinite(snap.liquidAssetsInPiastres)
        ? Math.round(snap.liquidAssetsInPiastres)
        : toPiastres(snap.liquidAssets || 0);
      const invested = Number.isFinite(snap.investedAssetsInPiastres)
        ? Math.round(snap.investedAssetsInPiastres)
        : toPiastres(snap.investedAssets || 0);
      const receivables = Number.isFinite(snap.lendingReceivablesInPiastres)
        ? Math.round(snap.lendingReceivablesInPiastres)
        : toPiastres(snap.lendingReceivables || 0);
      coarseInPiastres = {
        liquidAssetsInPiastres: liquid,
        investedAssetsInPiastres: invested,
        lendingReceivablesInPiastres: receivables,
      };
      totalAssetsInPiastres = liquid + invested + receivables;
    }

    return {
      snapshotDate: snap.snapshotDate,
      allocationMode,
      netWorth: fromPiastres(netWorthInPiastres),
      netWorthInPiastres,
      totalAssets: fromPiastres(totalAssetsInPiastres),
      totalAssetsInPiastres,
      liabilities: fromPiastres(liabilitiesInPiastres),
      liabilitiesInPiastres,
      coarseInPiastres,
      allocationInPiastres,
    };
  });

  const latestGranular = [...snapshots].reverse().find((s) => s.allocationMode === 'granular_8');
  const latestSnapshot = snapshots.length > 0 ? snapshots[snapshots.length - 1] : null;

  return {
    range: normalizedRange,
    granularStartDate,
    snapshots,
    latestAllocation: latestGranular
      ? {
          snapshotDate: latestGranular.snapshotDate,
          allocationMode: 'granular_8',
          allocationInPiastres: latestGranular.allocationInPiastres,
          coarseInPiastres: latestGranular.coarseInPiastres,
        }
      : latestSnapshot
      ? {
          snapshotDate: latestSnapshot.snapshotDate,
          allocationMode: latestSnapshot.allocationMode,
          allocationInPiastres: null,
          coarseInPiastres: latestSnapshot.coarseInPiastres,
        }
      : null,
  };
}

module.exports = {
  GRANULAR_ASSET_KEYS,
  toUtcDateKey,
  classifySnapshotAllocationMode,
  downAggregateGranularToCoarse,
  captureNetWorthSnapshot,
  runDailyNetWorthSnapshots,
  getNetWorthHistory,
  getNetWorthBreakdown,
};
