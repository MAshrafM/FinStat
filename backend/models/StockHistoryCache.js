// backend/models/StockHistoryCache.js
const mongoose = require('mongoose');

const StockBarSchema = new mongoose.Schema(
  {
    date: {
      type: String, // UTC YYYY-MM-DD
      required: true,
      trim: true,
    },
    close: {
      type: Number, // Raw market close (EGP)
      required: true,
    },
    adjclose: {
      type: Number, // Split/dividend-adjusted close (EGP) — canonical basis for indicators & chart
      required: true,
    },
  },
  { _id: false }
);

/**
 * Global (non-tenant) 1Y daily OHLCV stock history cache (Phase 5b — R9-1).
 * Intentionally excluded from tenant EJSON backup (backupExporter.js:COLLECTIONS_TO_EXPORT).
 */
const StockHistoryCacheSchema = new mongoose.Schema(
  {
    stockCode: {
      type: String, // Canonical EGX code, e.g. 'COMI'
      required: true,
      trim: true,
      uppercase: true,
    },
    providerSymbols: {
      yahoo: {
        type: String, // e.g. 'COMI.CA'
        required: true,
        trim: true,
        uppercase: true,
      },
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
      enum: ['fresh', 'stale', 'unavailable', 'degraded'],
      default: 'unavailable',
    },
    priceTimestamp: {
      type: Date,
      default: null,
    },
    lastSyncedAt: {
      type: Date,
      default: null,
    },
    bars: {
      type: [StockBarSchema],
      default: [],
    },
  },
  { timestamps: true }
);

StockHistoryCacheSchema.index({ stockCode: 1 }, { unique: true });
StockHistoryCacheSchema.index({ lastSyncedAt: 1 });

module.exports = mongoose.model('StockHistoryCache', StockHistoryCacheSchema);
