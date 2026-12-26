// backend/utils/last4Guard.js
const BankAccount = require('../models/BankAccount');
const CreditCard = require('../models/CreditCard');
const { ConflictError } = require('./errors');
const { withSession } = require('./ledgerHelpers');

/**
 * Ensures a non-empty 4-digit `last4` is unique per user across BOTH active BankAccount
 * and CreditCard records so incoming SMS/notification routing is never ambiguous.
 *
 * @param {object} opts
 * @param {string|import('mongoose').Types.ObjectId} opts.userId
 * @param {string} opts.last4
 * @param {'BankAccount'|'CreditCard'} [opts.excludeModel]
 * @param {string|import('mongoose').Types.ObjectId|null} [opts.excludeId]
 * @param {import('mongoose').ClientSession|null} [opts.session]
 */
async function assertUniqueLast4ForUser({
  userId,
  last4,
  excludeModel = null,
  excludeId = null,
  session = null,
}) {
  const normalized = typeof last4 === 'string' ? last4.trim() : '';
  if (!normalized) return;

  const bankQuery = {
    user: userId,
    deletedAt: null,
    last4: normalized,
  };
  if (excludeModel === 'BankAccount' && excludeId) {
    bankQuery._id = { $ne: excludeId };
  }

  const cardQuery = {
    user: userId,
    deletedAt: null,
    last4: normalized,
  };
  if (excludeModel === 'CreditCard' && excludeId) {
    cardQuery._id = { $ne: excludeId };
  }

  const [existingBank, existingCard] = await Promise.all([
    withSession(BankAccount.findOne(bankQuery).select('_id name accountType').lean(), session),
    withSession(CreditCard.findOne(cardQuery).select('_id name bank').lean(), session),
  ]);

  if (existingBank) {
    throw new ConflictError(
      `Card/account last 4 digits "${normalized}" is already assigned to account "${existingBank.name}".`
    );
  }
  if (existingCard) {
    throw new ConflictError(
      `Card/account last 4 digits "${normalized}" is already assigned to credit card "${existingCard.name}".`
    );
  }
}

module.exports = {
  assertUniqueLast4ForUser,
};
