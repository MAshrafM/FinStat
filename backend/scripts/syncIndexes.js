// backend/scripts/syncIndexes.js
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const RebalancingTarget = require('../models/RebalancingTarget');
const Budget = require('../models/Budget');
const { logger } = require('../utils/logger');

/**
 * Dynamically loads all Mongoose models from `backend/models/`.
 * @returns {Array<import('mongoose').Model>}
 */
function loadAllModels() {
  const modelsDir = path.join(__dirname, '../models');
  const files = fs
    .readdirSync(modelsDir)
    .filter((file) => file.endsWith('.js'))
    .sort();

  const models = [];
  for (const file of files) {
    const exported = require(path.join(modelsDir, file));
    if (exported && typeof exported.createIndexes === 'function' && exported.modelName) {
      models.push(exported);
    }
  }
  return models;
}

/**
 * Finds users with >1 active RebalancingTarget (`isActive: true`).
 * Keeps the most recently updated target active and deactivates older duplicates.
 *
 * @param {Object} [options={}]
 * @param {boolean} [options.dryRun=false]
 * @returns {Promise<{ duplicateUsers: number, deactivatedCount: number }>}
 */
async function dedupeActiveRebalancingTargets({ dryRun = false } = {}) {
  const duplicateGroups = await RebalancingTarget.aggregate([
    { $match: { isActive: true } },
    { $sort: { updatedAt: -1, _id: -1 } },
    {
      $group: {
        _id: '$user',
        ids: { $push: '$_id' },
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
  ]);

  let deactivatedCount = 0;
  for (const group of duplicateGroups) {
    const idsToDeactivate = group.ids.slice(1);
    deactivatedCount += idsToDeactivate.length;
    if (!dryRun && idsToDeactivate.length > 0) {
      await RebalancingTarget.updateMany(
        { _id: { $in: idsToDeactivate } },
        { $set: { isActive: false } }
      );
    }
  }

  return {
    duplicateUsers: duplicateGroups.length,
    deactivatedCount,
  };
}

/**
 * Reports active Budget duplicate keys so operators can run `dedupeAndNormalizeBudgets.js`
 * before enforcing Budget's unique partial index.
 *
 * @returns {Promise<number>} Number of duplicate key groups
 */
async function checkDuplicateActiveBudgets() {
  const groups = await Budget.aggregate([
    { $match: { deletedAt: null } },
    {
      $group: {
        _id: {
          user: '$user',
          category: '$category',
          period: '$period',
          year: '$year',
          month: '$month',
          quarter: '$quarter',
        },
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
  ]);
  return groups.length;
}

/**
 * Non-destructively creates all schema-defined indexes across FinStat models using
 * `Model.createIndexes()` (never `Model.syncIndexes()`, preserving all legacy indexes).
 *
 * @param {Object} [options={}]
 * @param {boolean} [options.dryRun=false]
 * @param {Array<import('mongoose').Model>} [options.models]
 * @returns {Promise<Object>}
 */
async function syncAllIndexes({ dryRun = false, models } = {}) {
  const targetModels = Array.isArray(models) && models.length > 0 ? models : loadAllModels();

  const rebalancingDedupe = await dedupeActiveRebalancingTargets({ dryRun });
  const duplicateBudgetGroups = await checkDuplicateActiveBudgets();

  if (duplicateBudgetGroups > 0) {
    logger.warn(
      { duplicateBudgetGroups },
      'Active Budget duplicates detected; run backend/scripts/dedupeAndNormalizeBudgets.js before enforcing unique Budget index'
    );
  }

  const results = [];
  for (const Model of targetModels) {
    const declaredIndexes = Model.schema.indexes();
    if (dryRun) {
      results.push({
        model: Model.modelName,
        declaredCount: declaredIndexes.length,
        status: 'dry_run',
      });
      continue;
    }

    await Model.createIndexes();
    const liveIndexes = await Model.collection.indexes();
    results.push({
      model: Model.modelName,
      declaredCount: declaredIndexes.length,
      liveCount: liveIndexes.length,
      status: 'created',
    });
  }

  return {
    dryRun,
    modelCount: targetModels.length,
    rebalancingDedupe,
    duplicateBudgetGroups,
    results,
  };
}

if (require.main === module) {
  (async () => {
    const dryRun = process.argv.includes('--dry-run');
    try {
      if (!process.env.MONGO_URI) {
        throw new Error('MONGO_URI environment variable is required');
      }
      await mongoose.connect(process.env.MONGO_URI, {
        serverSelectionTimeoutMS: 5000,
        connectTimeoutMS: 5000,
      });

      const summary = await syncAllIndexes({ dryRun });
      console.log(JSON.stringify(summary, null, 2));
      await mongoose.disconnect();
      process.exit(0);
    } catch (err) {
      console.error('Index sync failed:', err);
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect().catch(() => {});
      }
      process.exit(1);
    }
  })();
}

module.exports = {
  loadAllModels,
  dedupeActiveRebalancingTargets,
  checkDuplicateActiveBudgets,
  syncAllIndexes,
};
