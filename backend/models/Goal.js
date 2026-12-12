// backend/models/Goal.js
const mongoose = require('mongoose');
const softDeletePlugin = require('../utils/softDeletePlugin');

const GoalSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    name: {
      type: String,
      required: [true, 'Goal name is required'],
      trim: true,
      maxlength: [100, 'Goal name cannot exceed 100 characters'],
    },
    category: {
      type: String,
      trim: true,
      maxlength: [60, 'Goal category cannot exceed 60 characters'],
      default: 'Emergency Fund',
    },
    targetAmount: {
      type: Number,
      required: [true, 'Target amount is required'],
      min: [1, 'Target amount must be at least 1'],
    },
    targetAmountInPiastres: {
      type: Number,
      required: true,
      min: [100, 'Target amount in piastres must be at least 100'],
    },
    currentAmount: {
      type: Number,
      default: 0,
      min: [0, 'Current amount cannot be negative'],
    },
    currentAmountInPiastres: {
      type: Number,
      default: 0,
      min: [0, 'Current amount in piastres cannot be negative'],
    },
    targetDate: {
      type: Date,
      default: null,
    },
    status: {
      type: String,
      enum: ['active', 'completed', 'archived'],
      default: 'active',
    },
    notes: {
      type: String,
      trim: true,
      maxlength: [500, 'Notes cannot exceed 500 characters'],
      default: '',
    },
  },
  {
    timestamps: true,
  }
);

GoalSchema.plugin(softDeletePlugin);
GoalSchema.index({ user: 1, deletedAt: 1, status: 1 });

module.exports = mongoose.model('Goal', GoalSchema);
