// backend/utils/piastreDualWrite.js
/**
 * Phase A2-4b (AUD2-DB-008):
 * Shared integer-piastre dual-write helpers for Mongoose pre('save') and
 * pre(['findOneAndUpdate', 'updateOne', 'updateMany']) query middleware.
 */
const { toPiastres } = require('./currencyUtils');

/**
 * Safely converts a finite numeric value to integer piastres, returning 0 for null/undefined/NaN.
 * @param {number|string|null|undefined} value
 * @returns {number}
 */
function safeToPiastres(value) {
  if (value === null || value === undefined || value === '') return 0;
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return toPiastres(num);
}

/**
 * Checks whether an update payload contains any MongoDB atomic operator keys ($set, $inc, etc.).
 */
function hasAtomicOperators(update) {
  return Object.keys(update).some((k) => k.startsWith('$'));
}

/**
 * Reads a key from either `update.$set` or top-level `update`, returning { found, value }.
 */
function readUpdateField(update, key) {
  if (update.$set && Object.prototype.hasOwnProperty.call(update.$set, key)) {
    return { found: true, value: update.$set[key] };
  }
  if (Object.prototype.hasOwnProperty.call(update, key)) {
    return { found: true, value: update[key] };
  }
  return { found: false, value: undefined };
}

/**
 * Writes a companion key into `update.$set` when atomic operators are present,
 * or directly onto `update` when the update is a plain top-level object,
 * avoiding MongoDB's "Modifiers operate on fields but we found type ..." / mixed operator errors.
 */
function writeUpdateField(update, key, value) {
  if (hasAtomicOperators(update)) {
    if (!update.$set) update.$set = {};
    update.$set[key] = value;
  } else {
    update[key] = value;
  }
}

/**
 * Synchronizes scalar float -> integer `*InPiastres` field mappings on a Mongoose query update object.
 * Safely ignores aggregation-pipeline updates (arrays) and null/undefined updates.
 *
 * @param {Object} update - Result of `this.getUpdate()`
 * @param {Array<{ source: string, target: string }>} scalarMappings
 * @param {Array<{ arrayPath: string, transform: (arr: Array) => Array }>} [arrayTransforms]
 * @param {Array<{ objectPath: string, transform: (obj: Object) => Object }>} [objectTransforms]
 */
function applyPiastreUpdateSync(update, scalarMappings = [], arrayTransforms = [], objectTransforms = []) {
  if (!update || typeof update !== 'object' || Array.isArray(update)) {
    return update;
  }

  for (const { source, target } of scalarMappings) {
    const { found, value } = readUpdateField(update, source);
    if (found) {
      writeUpdateField(update, target, safeToPiastres(value));
    }
  }

  for (const { arrayPath, transform } of arrayTransforms) {
    const { found, value } = readUpdateField(update, arrayPath);
    if (found && Array.isArray(value)) {
      const transformed = transform(value);
      if (update.$set && Object.prototype.hasOwnProperty.call(update.$set, arrayPath)) {
        update.$set[arrayPath] = transformed;
      } else {
        writeUpdateField(update, arrayPath, transformed);
      }
    }
  }

  for (const { objectPath, transform } of objectTransforms) {
    const { found, value } = readUpdateField(update, objectPath);
    if (found && value && typeof value === 'object' && !Array.isArray(value)) {
      const transformed = transform(value);
      if (update.$set && Object.prototype.hasOwnProperty.call(update.$set, objectPath)) {
        update.$set[objectPath] = transformed;
      } else {
        writeUpdateField(update, objectPath, transformed);
      }
    }
  }

  return update;
}

/**
 * Attaches `pre(['findOneAndUpdate', 'updateOne', 'updateMany'])` dual-write sync to a Mongoose schema.
 */
function attachPiastreUpdateMiddleware(schema, { scalarMappings = [], arrayTransforms = [], objectTransforms = [] }) {
  schema.pre(['findOneAndUpdate', 'updateOne', 'updateMany'], function syncPiastresOnUpdate() {
    const update = this.getUpdate();
    applyPiastreUpdateSync(update, scalarMappings, arrayTransforms, objectTransforms);
  });
}

module.exports = {
  safeToPiastres,
  applyPiastreUpdateSync,
  attachPiastreUpdateMiddleware,
};
