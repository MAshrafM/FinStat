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

/**
 * Computes and atomically upserts a single user's canonical Net Worth snapshot for a UTC day.
 * Idempotent: running twice on the same UTC date updates the single (user, snapshotDate) record.
 */
async function captureNetWorthSnapshot(userId, asOfDate = new Date()) {
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const snapshotDate = toUtcDateKey(asOfDate);
  const nw = await computeCanonicalNetWorth(userObjectId);

  const liquidAssetsInPiastres = toPiastres(nw.totalLiquidAssets || 0);
  const investedAssetsInPiastres = toPiastres(nw.investedMarketValue || 0);
  const lendingReceivablesInPiastres = toPiastres(nw.lendingReceivables || 0);
  const liabilitiesInPiastres = toPiastres(nw.totalLiabilities || 0);
  const netWorthInPiastres = Number.isFinite(nw.netWorthInPiastres)
    ? Math.round(nw.netWorthInPiastres)
    : toPiastres(nw.netWorth || 0);

  const doc = await NetWorthSnapshot.findOneAndUpdate(
    { user: userObjectId, snapshotDate },
    {
      $set: {
        netWorth: fromPiastres(netWorthInPiastres),
        netWorthInPiastres,
        liquidAssets: fromPiastres(liquidAssetsInPiastres),
        liquidAssetsInPiastres,
        investedAssets: fromPiastres(investedAssetsInPiastres),
        investedAssetsInPiastres,
        lendingReceivables: fromPiastres(lendingReceivablesInPiastres),
        lendingReceivablesInPiastres,
        liabilities: fromPiastres(liabilitiesInPiastres),
        liabilitiesInPiastres,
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

module.exports = {
  toUtcDateKey,
  captureNetWorthSnapshot,
  runDailyNetWorthSnapshots,
  getNetWorthHistory,
};
