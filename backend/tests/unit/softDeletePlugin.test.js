// backend/tests/unit/softDeletePlugin.test.js
const mongoose = require('mongoose');
const softDeletePlugin = require('../../utils/softDeletePlugin');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');

const { hasDeletedAtCondition } = softDeletePlugin;

const TestSoftItemSchema = new mongoose.Schema({
  name: { type: String, required: true },
  group: { type: String, default: 'default' },
});
TestSoftItemSchema.plugin(softDeletePlugin);

const TestSoftItem =
  mongoose.models.TestSoftItem || mongoose.model('TestSoftItem', TestSoftItemSchema);

describe('Phase A2-1c softDeletePlugin Unit Tests', () => {
  const originalFlag = process.env.ENABLE_SOFT_DELETE_HOOKS;

  beforeAll(async () => {
    await connect();
  });

  afterAll(async () => {
    if (originalFlag === undefined) {
      delete process.env.ENABLE_SOFT_DELETE_HOOKS;
    } else {
      process.env.ENABLE_SOFT_DELETE_HOOKS = originalFlag;
    }
    await closeDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
  });

  describe('hasDeletedAtCondition helper', () => {
    it('detects top-level and nested deletedAt conditions while ignoring deletedAt: undefined', () => {
      expect(hasDeletedAtCondition({ deletedAt: null })).toBe(true);
      expect(hasDeletedAtCondition({ deletedAt: { $ne: null } })).toBe(true);
      expect(hasDeletedAtCondition({ $and: [{ name: 'a' }, { deletedAt: { $ne: null } }] })).toBe(true);
      expect(hasDeletedAtCondition({ $or: [{ deletedAt: null }, { name: 'b' }] })).toBe(true);
      expect(hasDeletedAtCondition({ deletedAt: undefined })).toBe(false);
      expect(hasDeletedAtCondition({ name: 'a' })).toBe(false);
      expect(hasDeletedAtCondition(null)).toBe(false);
    });
  });

  describe('Feature flag disabled (ENABLE_SOFT_DELETE_HOOKS !== "true")', () => {
    it('acts as a no-op so queries without explicit deletedAt return soft-deleted docs too', async () => {
      process.env.ENABLE_SOFT_DELETE_HOOKS = 'false';
      const active = await TestSoftItem.create({ name: 'active' });
      const deleted = await TestSoftItem.create({ name: 'deleted', deletedAt: new Date() });

      const all = await TestSoftItem.find({});
      expect(all.map((d) => d._id.toString()).sort()).toEqual(
        [active._id.toString(), deleted._id.toString()].sort()
      );
    });
  });

  describe('Feature flag enabled (ENABLE_SOFT_DELETE_HOOKS === "true")', () => {
    beforeEach(() => {
      process.env.ENABLE_SOFT_DELETE_HOOKS = 'true';
    });

    it('filters soft-deleted documents on find, findOne, countDocuments, distinct, and findOneAndUpdate', async () => {
      const active = await TestSoftItem.create({ name: 'active', group: 'g1' });
      const deleted = await TestSoftItem.create({ name: 'deleted', group: 'g2', deletedAt: new Date() });

      const found = await TestSoftItem.find({});
      expect(found.map((d) => d.name)).toEqual(['active']);

      expect(await TestSoftItem.findOne({ _id: deleted._id })).toBeNull();
      expect(await TestSoftItem.countDocuments({})).toBe(1);
      expect(await TestSoftItem.distinct('group', {})).toEqual(['g1']);

      const updatedDeleted = await TestSoftItem.findOneAndUpdate(
        { _id: deleted._id },
        { $set: { name: 'mutated' } },
        { new: true }
      );
      expect(updatedDeleted).toBeNull();

      const updatedActive = await TestSoftItem.findOneAndUpdate(
        { _id: active._id },
        { $set: { name: 'active-updated' } },
        { new: true }
      );
      expect(updatedActive.name).toBe('active-updated');
    });

    it('supports opt-out via includeDeleted, withDeleted(), onlyDeleted(), and explicit deletedAt filters', async () => {
      await TestSoftItem.create({ name: 'active' });
      const deleted = await TestSoftItem.create({ name: 'deleted', deletedAt: new Date() });

      expect(await TestSoftItem.find({ deletedAt: undefined })).toHaveLength(1);
      expect(await TestSoftItem.find({}).withDeleted()).toHaveLength(2);
      expect(await TestSoftItem.find({}, null, { includeDeleted: true })).toHaveLength(2);

      const onlyDel = await TestSoftItem.find({}).onlyDeleted();
      expect(onlyDel).toHaveLength(1);
      expect(onlyDel[0]._id.toString()).toBe(deleted._id.toString());
    });

    it('filters soft-deleted documents in aggregate(), coalesces stage-0 $match, and respects includeDeleted', async () => {
      await TestSoftItem.create({ name: 'active', group: 'g1' });
      await TestSoftItem.create({ name: 'deleted', group: 'g1', deletedAt: new Date() });

      const agg1 = await TestSoftItem.aggregate([{ $match: { group: 'g1' } }]);
      expect(agg1).toHaveLength(1);
      expect(agg1[0].name).toBe('active');

      const aggWithDeleted = await TestSoftItem.aggregate([{ $match: { group: 'g1' } }]).option({
        includeDeleted: true,
      });
      expect(aggWithDeleted).toHaveLength(2);

      const aggExplicitDeleted = await TestSoftItem.aggregate([
        { $match: { group: 'g1', deletedAt: { $ne: null } } },
      ]);
      expect(aggExplicitDeleted).toHaveLength(1);
      expect(aggExplicitDeleted[0].name).toBe('deleted');
    });
  });
});
