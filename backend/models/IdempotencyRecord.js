// backend/models/IdempotencyRecord.js
const mongoose = require('mongoose');
const { Schema } = mongoose;

const IdempotencyRecordSchema = new Schema({
  user: {
    type: Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  key: {
    type: String,
    required: true,
    trim: true,
    maxlength: 128,
  },
  method: {
    type: String,
    required: true,
  },
  path: {
    type: String,
    required: true,
  },
  requestHash: {
    type: String,
    required: true,
  },
  state: {
    type: String,
    enum: ['in_progress', 'completed'],
    default: 'in_progress',
  },
  statusCode: {
    type: Number,
    default: null,
  },
  responseBody: {
    type: Schema.Types.Mixed,
    default: null,
  },
  lockedAt: {
    type: Date,
    default: Date.now,
  },
  completedAt: {
    type: Date,
    default: null,
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
});

IdempotencyRecordSchema.index({ user: 1, key: 1 }, { unique: true });
IdempotencyRecordSchema.index({ createdAt: 1 }, { expireAfterSeconds: 86400 });

module.exports = mongoose.model('IdempotencyRecord', IdempotencyRecordSchema);
