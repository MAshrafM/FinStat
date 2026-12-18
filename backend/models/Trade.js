// backend/models/Trade.js
const mongoose = require('mongoose');
const Schema = mongoose.Schema;
const softDeletePlugin = require('../utils/softDeletePlugin');

const TradeSchema = new mongoose.Schema({
  user: {
    type: Schema.Types.ObjectId,
    ref: 'User', // Reference to User model
    required: true,
  },
  date: {
    type: Date,
    required: true,
  },
  broker: {
    type: String,
    required: true,
    trim: true,
    maxlength: [50, 'Broker name cannot exceed 50 characters'],
    default: 'Thndr',
  },
  stockCode: {
    type: String,
    // Not required for cash transactions like TopUp/Withdraw
    required: function () {
      return [
        'Buy',
        'Sell',
        'Dividend',
        'Split',
        'RightsGrant',
        'RightsBuy',
        'RightsSell',
        'RightsExercise',
        'RightsExpire',
      ].includes(this.type);
    },
  },
  type: {
    type: String,
    required: true,
    enum: [
      'Buy',
      'Sell',
      'TopUp',
      'Dividend',
      'Withdraw',
      'Split',
      'RightsGrant',
      'RightsBuy',
      'RightsSell',
      'RightsExercise',
      'RightsExpire',
    ],
  },
  splitRatio: {
    type: Number,
    default: null,
  },
  appliedDynamically: {
    type: Boolean,
    default: false,
  },
  price: { // Price per share (EGP)
    type: Number,
    default: 0,
  },
  priceInPiastres: {
    type: Number,
    default: 0,
  },
  shares: {
    type: Number,
    default: 0,
  },
  fees: {
    type: Number,
    default: 0,
  },
  feesInPiastres: {
    type: Number,
    default: 0,
  },
  totalValue: { // Total cash value (EGP)
    type: Number,
    required: true,
  },
  totalValueInPiastres: {
    type: Number,
    default: 0,
  },
  iteration: {
    type: Number,
  },
  linkedExpenditureId: {
    type: Schema.Types.ObjectId,
    ref: 'Expenditure',
    default: null,
    index: true,
  },
  // Phase 5a (W5a / ADR-05): Optional EGX Subscription Rights fields
  underlyingStockCode: {
    type: String,
    trim: true,
    uppercase: true,
    default: null,
  },
  rightsSource: {
    type: String,
    enum: ['granted', 'purchased', null],
    default: null,
  },
  rightsUnits: {
    type: Number,
    default: null,
  },
  subscriptionPrice: {
    type: Number,
    default: null,
  },
  subscriptionPriceInPiastres: {
    type: Number,
    default: null,
  },
  linkedRightsActionId: {
    type: Schema.Types.ObjectId,
    ref: 'CorporateAction',
    default: null,
  },
}, {
  timestamps: true,
});

TradeSchema.plugin(softDeletePlugin);

TradeSchema.index({ user: 1, date: -1 });
TradeSchema.index({ user: 1, broker: 1, stockCode: 1 });
TradeSchema.index({ user: 1, deletedAt: 1 });
TradeSchema.index({ user: 1, deletedAt: 1, date: -1 });

module.exports = mongoose.model('Trade', TradeSchema);
