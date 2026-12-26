// backend/models/PendingSmsTransaction.js
const mongoose = require('mongoose');
const Schema = mongoose.Schema;

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

const PendingSmsTransactionSchema = new Schema(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    source: {
      type: String,
      enum: ['sms', 'notification'],
      default: 'sms',
    },
    sender: {
      type: String,
      trim: true,
      default: '',
      maxlength: 100,
    },
    appName: {
      type: String,
      trim: true,
      default: '',
      maxlength: 100,
    },
    // Cleared (set to null) immediately upon approve or dismiss for privacy (R8, R9)
    rawBody: {
      type: String,
      default: null,
      maxlength: 2000,
    },
    dedupHash: {
      type: String,
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['pending', 'approved', 'dismissed'],
      default: 'pending',
    },
    parsed: {
      provider: { type: String, default: 'generic' },
      template: { type: String, default: '' },
      direction: { type: String, enum: ['debit', 'credit'], default: 'debit' },
      amount: { type: Number, required: true },
      amountInPiastres: { type: Number, required: true },
      currency: { type: String, default: 'EGP', uppercase: true, trim: true },
      serviceFeeInPiastres: { type: Number, default: 0 },
      last4: { type: String, trim: true, default: '', maxlength: 4 },
      merchant: { type: String, trim: true, default: '', maxlength: 200 },
      transactionDate: { type: Date, required: true },
      externalTxId: { type: String, trim: true, default: '', maxlength: 100 },
      availableBalance: { type: Number, default: null },
      accountTypeHint: { type: String, default: null },
      confidence: { type: String, enum: ['high', 'medium', 'low'], default: 'medium' },
    },
    matchedTargetType: {
      type: String,
      enum: ['CreditCard', 'BankAccount', null],
      default: null,
    },
    matchedCreditCardId: {
      type: Schema.Types.ObjectId,
      ref: 'CreditCard',
      default: null,
    },
    matchedBankAccountId: {
      type: Schema.Types.ObjectId,
      ref: 'BankAccount',
      default: null,
    },
    suggestedCategory: {
      type: String,
      trim: true,
      default: '',
      maxlength: 100,
    },
    loggedTargetType: {
      type: String,
      enum: ['CreditCard', 'Expenditure', null],
      default: null,
    },
    loggedRecordId: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + THIRTY_DAYS_MS),
    },
  },
  { timestamps: true }
);

PendingSmsTransactionSchema.index({ user: 1, status: 1, createdAt: -1 });
PendingSmsTransactionSchema.index({ user: 1, dedupHash: 1 });
PendingSmsTransactionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('PendingSmsTransaction', PendingSmsTransactionSchema);
