// backend/models/NetWorthSnapshot.js
const mongoose = require('mongoose');
const Schema = mongoose.Schema;

const NetWorthSnapshotSchema = new mongoose.Schema(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    snapshotDate: {
      type: String, // UTC YYYY-MM-DD
      required: true,
      trim: true,
    },
    netWorth: {
      type: Number,
      required: true,
    },
    netWorthInPiastres: {
      type: Number,
      required: true,
    },
    liquidAssets: {
      type: Number,
      default: 0,
    },
    liquidAssetsInPiastres: {
      type: Number,
      default: 0,
    },
    investedAssets: {
      type: Number,
      default: 0,
    },
    investedAssetsInPiastres: {
      type: Number,
      default: 0,
    },
    lendingReceivables: {
      type: Number,
      default: 0,
    },
    lendingReceivablesInPiastres: {
      type: Number,
      default: 0,
    },
    liabilities: {
      type: Number,
      default: 0,
    },
    liabilitiesInPiastres: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

// Unique compound index guaranteeing at most 1 snapshot per user per UTC day
NetWorthSnapshotSchema.index({ user: 1, snapshotDate: 1 }, { unique: true });

module.exports = mongoose.model('NetWorthSnapshot', NetWorthSnapshotSchema);
