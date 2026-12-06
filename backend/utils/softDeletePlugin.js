// backend/utils/softDeletePlugin.js

const MUST_BE_FIRST_STAGES = new Set(['$geoNear', '$indexStats', '$search', '$searchMeta']);

const isSoftDeleteHooksEnabled = () => process.env.ENABLE_SOFT_DELETE_HOOKS === 'true';

/**
 * Recursively checks whether a query or $match filter already specifies a `deletedAt` condition
 * (checking `filter.deletedAt !== undefined` so `{ deletedAt: undefined }` does not bypass).
 */
const hasDeletedAtCondition = (filter) => {
  if (!filter || typeof filter !== 'object') return false;

  if (Object.prototype.hasOwnProperty.call(filter, 'deletedAt') && filter.deletedAt !== undefined) {
    return true;
  }

  for (const logicalOp of ['$and', '$or', '$nor']) {
    if (Array.isArray(filter[logicalOp])) {
      if (filter[logicalOp].some((branch) => hasDeletedAtCondition(branch))) {
        return true;
      }
    }
  }

  return false;
};

/**
 * Mongoose plugin to enable soft deletes across models.
 * Adds deletedAt field, softDelete() and restore() instance methods,
 * query helpers (notDeleted, onlyDeleted, withDeleted), and feature-flagged
 * opt-out pre-query / pre-aggregate hooks (ENABLE_SOFT_DELETE_HOOKS=true).
 *
 * @param {import('mongoose').Schema} schema
 */
const softDeletePlugin = (schema) => {
  if (!schema.path('deletedAt')) {
    schema.add({
      deletedAt: {
        type: Date,
        default: null,
        index: true,
      },
    });
  }

  // Instance method to soft delete
  schema.methods.softDelete = async function (session = null) {
    this.deletedAt = new Date();
    return await this.save(session ? { session } : undefined);
  };

  // Instance method to restore
  schema.methods.restore = async function (session = null) {
    this.deletedAt = null;
    return await this.save(session ? { session } : undefined);
  };

  // Query helper for active (not soft-deleted) documents
  schema.query.notDeleted = function () {
    return this.where({ deletedAt: null });
  };

  // Query helper for only soft-deleted documents
  schema.query.onlyDeleted = function () {
    return this.where({ deletedAt: { $ne: null } });
  };

  // Query helper to opt out of automatic soft-delete filtering (e.g. historical lookups, admin/restore)
  schema.query.withDeleted = function () {
    return this.setOptions({ includeDeleted: true });
  };

  // Opt-out query hook across find / findOne / findOneAnd* / countDocuments / distinct
  schema.pre(/^(find|countDocuments|distinct)/, function () {
    if (!isSoftDeleteHooksEnabled()) return;

    const opts = typeof this.getOptions === 'function' ? this.getOptions() : {};
    if (opts && opts.includeDeleted === true) return;

    const filter = typeof this.getFilter === 'function' ? this.getFilter() : {};
    if (hasDeletedAtCondition(filter)) return;

    this.where({ deletedAt: null });
  });

  // Opt-out aggregate hook (coalescing stage-0 $match and respecting $geoNear/$indexStats/$search)
  schema.pre('aggregate', function () {
    if (!isSoftDeleteHooksEnabled()) return;
    if (this.options && this.options.includeDeleted === true) return;

    const pipeline = this.pipeline();
    if (!Array.isArray(pipeline)) return;

    if (pipeline.length === 0) {
      pipeline.unshift({ $match: { deletedAt: null } });
      return;
    }

    const firstStage = pipeline[0];
    const firstKey = firstStage && typeof firstStage === 'object' ? Object.keys(firstStage)[0] : null;

    if (firstKey === '$match') {
      if (hasDeletedAtCondition(firstStage.$match)) return;
      firstStage.$match.deletedAt = null;
      return;
    }

    if (firstKey && MUST_BE_FIRST_STAGES.has(firstKey)) {
      const secondStage = pipeline[1];
      if (secondStage && secondStage.$match) {
        if (hasDeletedAtCondition(secondStage.$match)) return;
        secondStage.$match.deletedAt = null;
        return;
      }
      pipeline.splice(1, 0, { $match: { deletedAt: null } });
      return;
    }

    pipeline.unshift({ $match: { deletedAt: null } });
  });
};

softDeletePlugin.hasDeletedAtCondition = hasDeletedAtCondition;

module.exports = softDeletePlugin;
