// backend/models/RateLimitEntry.js
/**
 * Phase A2-1e (AUD2-SEC-006):
 * Lightweight MongoDB TTL-backed rate-limit bucket collection reusing the
 * existing Mongoose connection pool across stateless serverless workers.
 */
const mongoose = require('mongoose');

const RateLimitEntrySchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
    },
    totalHits: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    versionKey: false,
  }
);

// Automatically purge expired buckets via MongoDB TTL monitor
RateLimitEntrySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('RateLimitEntry', RateLimitEntrySchema);
