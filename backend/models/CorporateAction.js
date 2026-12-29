// backend/models/CorporateAction.js
const mongoose = require('mongoose');
const Schema = mongoose.Schema;
const softDeletePlugin = require('../utils/softDeletePlugin');

const CorporateActionSchema = new mongoose.Schema({
  user: {
    type: Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  stockCode: {
    type: String,
    required: true,
    trim: true,
    uppercase: true,
  },
  broker: {
    type: String,
    required: true,
    trim: true,
    maxlength: [50, 'Broker name cannot exceed 50 characters'],
  },
  type: {
    type: String,
    required: true,
    enum: ['split', 'bonus', 'rights_issue'],
  },
  ratio: {
    type: Number,
    required: true,
    min: 0.0001,
  },
  effectiveDate: {
    type: Date,
    required: true,
  },
  notes: {
    type: String,
    trim: true,
    default: '',
  },
  appliedDynamically: {
    type: Boolean,
    default: false,
    index: true,
  },
  // Phase 5a (W5a / ADR-05): Optional EGX Subscription Rights metadata
  rightsTicker: {
    type: String,
    trim: true,
    uppercase: true,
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
  subscriptionFees: {
    type: Number,
    default: null,
  },
  subscriptionFeesInPiastres: {
    type: Number,
    default: null,
  },
  expiryDate: {
    type: Date,
    default: null,
  },
}, {
  timestamps: true,
});

CorporateActionSchema.plugin(softDeletePlugin);

CorporateActionSchema.index({ user: 1, stockCode: 1, effectiveDate: 1 });
CorporateActionSchema.index({ user: 1, deletedAt: 1 });

module.exports = mongoose.model('CorporateAction', CorporateActionSchema);
