// backend/services/goalService.js
const mongoose = require('mongoose');
const Goal = require('../models/Goal');
const { toPiastres, fromPiastres } = require('../utils/currencyUtils');
const { ForbiddenError, NotFoundError, ConflictError } = require('../utils/errors');
const { logger } = require('../utils/logger');

function assertCanModify(canModify) {
  if (!canModify) {
    throw new ForbiddenError('View-only accounts cannot modify financial goals');
  }
}

function serializeGoal(goalDoc) {
  const obj = typeof goalDoc.toObject === 'function' ? goalDoc.toObject() : { ...goalDoc };
  const targetP = obj.targetAmountInPiastres ?? toPiastres(obj.targetAmount || 0);
  const currentP = obj.currentAmountInPiastres ?? toPiastres(obj.currentAmount || 0);
  const remainingP = Math.max(0, targetP - currentP);
  const progressPct = targetP > 0 ? Math.min(100, Math.round((currentP / targetP) * 100)) : 0;

  return {
    ...obj,
    targetAmount: fromPiastres(targetP),
    targetAmountInPiastres: targetP,
    currentAmount: fromPiastres(currentP),
    currentAmountInPiastres: currentP,
    remainingAmount: fromPiastres(remainingP),
    remainingAmountInPiastres: remainingP,
    progressPct,
  };
}

async function listGoals(userId) {
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const docs = await Goal.find({ user: userObjectId, deletedAt: null })
    .sort({ status: 1, targetDate: 1, createdAt: -1 })
    .lean();

  const goals = docs.map(serializeGoal);

  let totalTargetInPiastres = 0;
  let totalSavedInPiastres = 0;
  let activeCount = 0;
  let completedCount = 0;

  for (const g of goals) {
    if (g.status !== 'archived') {
      totalTargetInPiastres += g.targetAmountInPiastres;
      totalSavedInPiastres += g.currentAmountInPiastres;
    }
    if (g.status === 'active') activeCount += 1;
    if (g.status === 'completed') completedCount += 1;
  }

  return {
    goals,
    summary: {
      totalTarget: fromPiastres(totalTargetInPiastres),
      totalTargetInPiastres,
      totalSaved: fromPiastres(totalSavedInPiastres),
      totalSavedInPiastres,
      activeCount,
      completedCount,
    },
  };
}

async function createGoal({ userId, data, canModify }) {
  assertCanModify(canModify);
  const userObjectId = new mongoose.Types.ObjectId(userId);

  const targetP = toPiastres(data.targetAmount);
  const currentP = toPiastres(data.currentAmount || 0);
  const initialStatus = data.status || (currentP >= targetP ? 'completed' : 'active');

  const created = await Goal.create({
    user: userObjectId,
    name: data.name,
    category: data.category || 'Emergency Fund',
    targetAmount: fromPiastres(targetP),
    targetAmountInPiastres: targetP,
    currentAmount: fromPiastres(currentP),
    currentAmountInPiastres: currentP,
    targetDate: data.targetDate || null,
    status: initialStatus,
    notes: data.notes || '',
  });

  logger.info({ goalId: created._id.toString(), status: created.status }, 'Created financial goal');
  return serializeGoal(created);
}

async function updateGoal({ userId, id, data, canModify }) {
  assertCanModify(canModify);
  const userObjectId = new mongoose.Types.ObjectId(userId);

  const goal = await Goal.findOne({ _id: id, user: userObjectId, deletedAt: null });
  if (!goal) {
    throw new NotFoundError('Financial goal not found');
  }

  if (data.name !== undefined) goal.name = data.name;
  if (data.category !== undefined) goal.category = data.category;
  if (data.notes !== undefined) goal.notes = data.notes;
  if (data.targetDate !== undefined) goal.targetDate = data.targetDate;

  if (data.targetAmount !== undefined) {
    const targetP = toPiastres(data.targetAmount);
    goal.targetAmountInPiastres = targetP;
    goal.targetAmount = fromPiastres(targetP);
  }
  if (data.currentAmount !== undefined) {
    const currentP = toPiastres(data.currentAmount);
    goal.currentAmountInPiastres = currentP;
    goal.currentAmount = fromPiastres(currentP);
  }

  if (data.status !== undefined) {
    goal.status = data.status;
  } else if (goal.status === 'active' && goal.currentAmountInPiastres >= goal.targetAmountInPiastres) {
    goal.status = 'completed';
  }

  await goal.save();
  logger.info({ goalId: goal._id.toString(), status: goal.status }, 'Updated financial goal');
  return serializeGoal(goal);
}

async function contributeToGoal({ userId, id, amount, canModify }) {
  assertCanModify(canModify);
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const deltaP = toPiastres(amount);

  const updated = await Goal.findOneAndUpdate(
    {
      _id: id,
      user: userObjectId,
      deletedAt: null,
      status: { $ne: 'archived' },
    },
    [
      {
        $set: {
          currentAmountInPiastres: { $add: ['$currentAmountInPiastres', deltaP] },
        },
      },
      {
        $set: {
          currentAmount: { $divide: ['$currentAmountInPiastres', 100] },
          status: {
            $cond: [
              {
                $and: [
                  { $eq: ['$status', 'active'] },
                  { $gte: ['$currentAmountInPiastres', '$targetAmountInPiastres'] },
                ],
              },
              'completed',
              '$status',
            ],
          },
        },
      },
    ],
    { returnDocument: 'after', updatePipeline: true }
  );

  if (!updated) {
    const existing = await Goal.findOne({ _id: id, user: userObjectId, deletedAt: null })
      .select('status')
      .lean();
    if (existing && existing.status === 'archived') {
      throw new ConflictError('Cannot contribute to an archived financial goal');
    }
    throw new NotFoundError('Financial goal not found');
  }

  logger.info({ goalId: updated._id.toString(), status: updated.status }, 'Recorded contribution to financial goal');
  return serializeGoal(updated);
}

async function deleteGoal({ userId, id, canModify }) {
  assertCanModify(canModify);
  const userObjectId = new mongoose.Types.ObjectId(userId);

  const deleted = await Goal.findOneAndUpdate(
    { _id: id, user: userObjectId, deletedAt: null },
    { $set: { deletedAt: new Date() } },
    { returnDocument: 'after' }
  );

  if (!deleted) {
    throw new NotFoundError('Financial goal not found');
  }

  logger.info({ goalId: deleted._id.toString() }, 'Soft-deleted financial goal');
  return { id: deleted._id.toString(), deleted: true };
}

module.exports = {
  listGoals,
  createGoal,
  updateGoal,
  contributeToGoal,
  deleteGoal,
  serializeGoal,
};
