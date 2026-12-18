// backend/models/StockWatchlist.js
const mongoose = require('mongoose');
const Schema = mongoose.Schema;

/**
 * Tenant-scoped EGX Stock Watchlist (Phase 5b — R9-1 / R10).
 * Capped at 50 tickers per user; included in tenant EJSON backup (COLLECTIONS_TO_EXPORT).
 */
const StockWatchlistSchema = new mongoose.Schema(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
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
    notes: {
      type: String,
      trim: true,
      maxlength: 250,
      default: '',
    },
  },
  { timestamps: true }
);

StockWatchlistSchema.index({ user: 1, stockCode: 1 }, { unique: true });

module.exports = mongoose.model('StockWatchlist', StockWatchlistSchema);
