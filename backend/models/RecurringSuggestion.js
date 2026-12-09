// backend/models/RecurringSuggestion.js
const mongoose = require('mongoose');
const Schema = mongoose.Schema;
const softDeletePlugin = require('../utils/softDeletePlugin');
const { safeToPiastres, attachPiastreUpdateMiddleware } = require('../utils/piastreDualWrite');

const RecurringSuggestionSchema = new mongoose.Schema(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    description: {
      type: String,
      required: true,
      trim: true,
    },
    category: {
      type: String,
      required: true,
      trim: true,
    },
    amount: {
      type: Number,
      required: true,
    },
    amountInPiastres: {
      type: Number,
      default: 0,
    },
    frequency: {
      type: String,
      enum: ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'],
      required: true,
    },
    confidenceScore: {
      type: Number,
      min: 0,
      max: 100,
      required: true,
    },
    detectedFrom: {
      type: Date,
      required: true,
    },
    detectedTo: {
      type: Date,
      required: true,
    },
    isAccepted: {
      type: Boolean,
      default: false,
    },
    isRejected: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

RecurringSuggestionSchema.pre('save', function syncSuggestionPiastres() {
  if (this.amount !== undefined && this.amount !== null) {
    this.amountInPiastres = safeToPiastres(this.amount);
  }
});

attachPiastreUpdateMiddleware(RecurringSuggestionSchema, {
  scalarMappings: [{ source: 'amount', target: 'amountInPiastres' }],
});

RecurringSuggestionSchema.plugin(softDeletePlugin);

RecurringSuggestionSchema.index({ user: 1, isAccepted: 1, isRejected: 1 });
RecurringSuggestionSchema.index({ user: 1, deletedAt: 1 });
RecurringSuggestionSchema.index(
  { user: 1, description: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } }
);

module.exports = mongoose.model('RecurringSuggestion', RecurringSuggestionSchema);
