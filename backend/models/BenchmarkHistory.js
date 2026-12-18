// backend/models/BenchmarkHistory.js
const mongoose = require('mongoose');

const BenchmarkBarSchema = new mongoose.Schema(
  {
    date: {
      type: String, // UTC YYYY-MM-DD
      required: true,
      trim: true,
    },
    close: {
      type: Number, // Canonical EGP decimal rounded to 2 decimal places
      required: true,
    },
  },
  { _id: false }
);

/**
 * Global (non-tenant) benchmark market history cache (Phase 4, R8-1).
 * Intentionally excluded from tenant EJSON backup (backupExporter.js:COLLECTIONS_TO_EXPORT).
 */
const BenchmarkHistorySchema = new mongoose.Schema(
  {
    symbol: {
      type: String,
      enum: ['GOLD_24K_EGP', 'USD_EGP'],
      required: true,
      trim: true,
    },
    label: {
      type: String,
      required: true,
      trim: true,
    },
    currency: {
      type: String,
      default: 'EGP',
      trim: true,
    },
    source: {
      type: String,
      default: 'yahoo_v8',
      trim: true,
    },
    status: {
      type: String,
      enum: ['fresh', 'stale', 'unavailable'],
      default: 'unavailable',
    },
    lastSyncedAt: {
      type: Date,
      default: null,
    },
    bars: {
      type: [BenchmarkBarSchema],
      default: [],
    },
  },
  { timestamps: true }
);

BenchmarkHistorySchema.index({ symbol: 1 }, { unique: true });

module.exports = mongoose.model('BenchmarkHistory', BenchmarkHistorySchema);
