// backend/models/PiastreShadowMetric.js
/**
 * Phase A2-4b (AUD2-DB-008):
 * Zero-PII telemetry recording integer-piastre vs decimal shadow-read divergence counts.
 */
const mongoose = require('mongoose');

const PiastreShadowMetricSchema = new mongoose.Schema(
  {
    modelName: {
      type: String,
      required: true,
      trim: true,
    },
    fieldName: {
      type: String,
      required: true,
      trim: true,
    },
    checkedCount: {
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
    lastCheckedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

PiastreShadowMetricSchema.index({ modelName: 1, fieldName: 1 }, { unique: true });

module.exports = mongoose.model('PiastreShadowMetric', PiastreShadowMetricSchema);
