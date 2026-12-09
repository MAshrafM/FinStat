// backend/models/NetWorthShadowMetric.js
const mongoose = require('mongoose');

/**
 * Privacy-safe aggregate shadow-read telemetry for USE_CANONICAL_NET_WORTH rollout (AUD2-FUNC-002).
 * Stores ONLY surface-level counts and max piastre delta per UTC day — ZERO user IDs or raw balances.
 */
const NetWorthShadowMetricSchema = new mongoose.Schema(
  {
    surface: {
      type: String,
      enum: ['portfolio_summary', 'comprehensive_report', 'purchasing_power'],
      required: true,
    },
    dateBucket: {
      type: String, // YYYY-MM-DD (UTC)
      required: true,
    },
    comparisonCount: {
      type: Number,
      default: 0,
    },
    divergenceCount: {
      type: Number,
      default: 0,
    },
    maxDeltaPiastres: {
      type: Number,
      default: 0,
    },
    lastDivergedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

NetWorthShadowMetricSchema.index({ surface: 1, dateBucket: 1 }, { unique: true });
NetWorthShadowMetricSchema.index({ updatedAt: 1 }, { expireAfterSeconds: 30 * 86400 });

module.exports = mongoose.model('NetWorthShadowMetric', NetWorthShadowMetricSchema);
