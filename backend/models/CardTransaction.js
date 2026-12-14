// backend/models/CardTransaction.js
const mongoose = require('mongoose');
const Schema = mongoose.Schema;
const softDeletePlugin = require('../utils/softDeletePlugin');
const { safeToPiastres, attachPiastreUpdateMiddleware } = require('../utils/piastreDualWrite');

const CardTransactionSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  card: { type: Schema.Types.ObjectId, ref: 'CreditCard', required: true },
  description: { type: String, required: true },
  category: { type: String, trim: true, default: 'Other' },
  amount: { type: Number, required: true },
  amountInPiastres: { type: Number, default: 0 },
  currency: {
    type: String,
    default: 'EGP',
    trim: true,
    uppercase: true,
  },
  foreignAmount: {
    type: Number,
    default: null,
  },
  exchangeRateSnapshot: {
    type: Number,
    default: 1,
  },
  date: { type: Date, required: true },
  type: { type: String, enum: ['Purchase', 'Installment'], required: true },
  createExpenditure: { type: Boolean, default: true },
  linkedExpenditureId: { type: Schema.Types.ObjectId, ref: 'Expenditure', default: null, index: true },
  installmentDetails: {
    months: { type: Number },
    monthlyPrincipal: { type: Number },
    monthlyPrincipalInPiastres: { type: Number, default: 0 },
    interest: { type: Number, default: 0 },
    interestInPiastres: { type: Number, default: 0 },
    cyclePaidInPiastres: { type: Number, default: 0 },
    lastCycleReset: { type: Date, default: null },
  },
  status: {
    type: String,
    enum: ['Due', 'Paid', 'Partial'],
    default: 'Due',
  },
  paidAmount: {
    type: Number,
    default: 0,
  },
  paidAmountInPiastres: {
    type: Number,
    default: 0,
  },
}, { timestamps: true });

CardTransactionSchema.pre('save', function syncCardTxPiastres() {
  if (this.amount !== undefined && this.amount !== null && (this.isModified('amount') || !this.amountInPiastres)) {
    this.amountInPiastres = safeToPiastres(this.amount);
  }
  if (this.paidAmount !== undefined && this.paidAmount !== null && (this.isModified('paidAmount') || this.paidAmountInPiastres === undefined)) {
    this.paidAmountInPiastres = safeToPiastres(this.paidAmount);
  }
  if (this.installmentDetails) {
    if (this.installmentDetails.monthlyPrincipal !== undefined && this.installmentDetails.monthlyPrincipal !== null) {
      this.installmentDetails.monthlyPrincipalInPiastres = safeToPiastres(this.installmentDetails.monthlyPrincipal);
    }
    if (this.installmentDetails.interest !== undefined && this.installmentDetails.interest !== null) {
      this.installmentDetails.interestInPiastres = safeToPiastres(this.installmentDetails.interest);
    }
  }
});

attachPiastreUpdateMiddleware(CardTransactionSchema, {
  scalarMappings: [
    { source: 'amount', target: 'amountInPiastres' },
    { source: 'paidAmount', target: 'paidAmountInPiastres' },
    { source: 'installmentDetails.monthlyPrincipal', target: 'installmentDetails.monthlyPrincipalInPiastres' },
    { source: 'installmentDetails.interest', target: 'installmentDetails.interestInPiastres' },
  ],
  objectTransforms: [
    {
      objectPath: 'installmentDetails',
      transform: (details) => ({
        ...details,
        ...(details.monthlyPrincipal !== undefined
          ? { monthlyPrincipalInPiastres: safeToPiastres(details.monthlyPrincipal) }
          : {}),
        ...(details.interest !== undefined
          ? { interestInPiastres: safeToPiastres(details.interest) }
          : {}),
      }),
    },
  ],
});

CardTransactionSchema.plugin(softDeletePlugin);

CardTransactionSchema.index({ user: 1, card: 1, date: -1 });
CardTransactionSchema.index({ user: 1, card: 1, type: 1, status: 1 });
CardTransactionSchema.index({ user: 1, deletedAt: 1 });
CardTransactionSchema.index({ user: 1, deletedAt: 1, date: -1 });
CardTransactionSchema.index({ user: 1, card: 1, deletedAt: 1, date: -1 });
CardTransactionSchema.index({ user: 1, deletedAt: 1, status: 1, type: 1 });

module.exports = mongoose.model('CardTransaction', CardTransactionSchema);
