// backend/models/TaxBracket.js
const mongoose = require('mongoose');
const { safeToPiastres, attachPiastreUpdateMiddleware } = require('../utils/piastreDualWrite');

const BracketLevelSchema = new mongoose.Schema({
  level: { type: Number },
  from: { type: Number, required: true },
  fromInPiastres: { type: Number, default: 0 },
  to: { type: Number, required: true }, // Use a very large number for infinity e.g. 1000000000
  toInPiastres: { type: Number, default: 0 },
  rate: { type: Number, required: true }, // percentage e.g. 2.5 for 2.5%, or 0.025
});

const TaxBracketSchema = new mongoose.Schema({
  country: {
    type: String,
    default: 'Egypt',
    trim: true,
  },
  year: {
    type: Number,
    required: true,
  },
  brackets: [BracketLevelSchema],
  personalExemption: {
    type: Number,
    default: 0,
  },
  personalExemptionInPiastres: {
    type: Number,
    default: 0,
  },
  isActive: {
    type: Boolean,
    default: true,
  },
  lastUpdated: {
    type: Date,
    default: Date.now,
  },
}, {
  timestamps: true,
});

TaxBracketSchema.pre('save', function syncTaxBracketPiastres() {
  if (this.personalExemption !== undefined && this.personalExemption !== null) {
    this.personalExemptionInPiastres = safeToPiastres(this.personalExemption);
  }
  if (Array.isArray(this.brackets)) {
    for (const b of this.brackets) {
      if (!b) continue;
      if (b.from !== undefined && b.from !== null) {
        b.fromInPiastres = safeToPiastres(b.from);
      }
      if (b.to !== undefined && b.to !== null) {
        b.toInPiastres = safeToPiastres(b.to);
      }
    }
  }
});

attachPiastreUpdateMiddleware(TaxBracketSchema, {
  scalarMappings: [{ source: 'personalExemption', target: 'personalExemptionInPiastres' }],
  arrayTransforms: [
    {
      arrayPath: 'brackets',
      transform: (brackets) =>
        brackets.map((b) =>
          b && typeof b === 'object'
            ? {
                ...b,
                ...(b.from !== undefined ? { fromInPiastres: safeToPiastres(b.from) } : {}),
                ...(b.to !== undefined ? { toInPiastres: safeToPiastres(b.to) } : {}),
              }
            : b
        ),
    },
  ],
});

TaxBracketSchema.index({ country: 1, year: 1 }, { unique: true });
TaxBracketSchema.index({ year: 1, isActive: 1 });

module.exports = mongoose.model('TaxBracket', TaxBracketSchema);
