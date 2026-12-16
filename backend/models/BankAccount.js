// backend/models/BankAccount.js
const mongoose = require('mongoose');
const Schema = mongoose.Schema;
const softDeletePlugin = require('../utils/softDeletePlugin');
const { fromPiastres } = require('../utils/currencyUtils');

const ACCOUNT_TYPES = ['Bank', 'Cash', 'Prepaid', 'EWallet'];
const LEGACY_BUCKETS = ['bank', 'cash', 'prepaid'];

const BankAccountSchema = new mongoose.Schema(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    accountType: {
      type: String,
      required: true,
      enum: ACCOUNT_TYPES,
    },
    legacyBucket: {
      type: String,
      required: true,
      enum: LEGACY_BUCKETS,
    },
    institution: {
      type: String,
      trim: true,
      default: '',
      maxlength: 100,
    },
    last4: {
      type: String,
      trim: true,
      default: '',
      maxlength: 4,
    },
    currentBalance: {
      type: Number,
      required: true,
      default: 0,
    },
    currentBalanceInPiastres: {
      type: Number,
      required: true,
      default: 0,
    },
    isDefault: {
      type: Boolean,
      default: false,
    },
    isArchived: {
      type: Boolean,
      default: false,
    },
    notes: {
      type: String,
      trim: true,
      default: '',
      maxlength: 500,
    },
  },
  {
    timestamps: true,
  }
);

BankAccountSchema.pre('save', function syncBalanceFromPiastres() {
  if (Number.isFinite(this.currentBalanceInPiastres)) {
    this.currentBalanceInPiastres = Math.round(this.currentBalanceInPiastres);
    this.currentBalance = fromPiastres(this.currentBalanceInPiastres);
  }
});

BankAccountSchema.plugin(softDeletePlugin);

BankAccountSchema.index({ user: 1, deletedAt: 1, legacyBucket: 1 });
BankAccountSchema.index({ user: 1, deletedAt: 1, isDefault: 1 });

module.exports = mongoose.model('BankAccount', BankAccountSchema);
module.exports.ACCOUNT_TYPES = ACCOUNT_TYPES;
module.exports.LEGACY_BUCKETS = LEGACY_BUCKETS;
