// backend/services/smsIngestService.js
const crypto = require('crypto');
const User = require('../models/User');
const BankAccount = require('../models/BankAccount');
const CreditCard = require('../models/CreditCard');
const CardTransaction = require('../models/CardTransaction');
const CategorizationRule = require('../models/CategorizationRule');
const PendingSmsTransaction = require('../models/PendingSmsTransaction');
const { parseSmsMessage } = require('../utils/smsParser');
const { evaluateRules } = require('../utils/ruleEngine');
const { toPiastres } = require('../utils/currencyUtils');
const { executeInTransaction, withSession } = require('../utils/ledgerHelpers');
const { createExpenditureFromCardTransaction } = require('../utils/cardPaymentBridge');
const ledgerService = require('./ledgerService');
const {
  generatePlaintextIngestToken,
  hashIngestToken,
} = require('../middleware/smsIngestAuth');
const {
  NotFoundError,
  ForbiddenError,
  ConflictError,
} = require('../utils/errors');
const { logger } = require('../utils/logger');

const DEDUP_WINDOW_MS = 2 * 60 * 1000;

const UTILITIES_KEYWORD_PATTERN =
  /\b(water|electric|electrical|electricity|gas|petrotrade|natgas|taqa|we|telecom|internet|adsl|fiber)\b|مياه|كهرباء|غاز|إنترنت|انترنت/i;

const TRANSPORTATION_KEYWORD_PATTERN =
  /\b(careem|uber|indrive|indriver|didi|swvl|taxi)\b|كريم|أوبر|اوبر|إن\s*درايف|ان\s*درايف|اندرايف|ديدي|سويفل/i;

const RIDE_HAILING_PROVIDERS = new Set(['careem', 'uber', 'indrive']);

function suggestDefaultCategory(merchant = '', provider = '') {
  if (RIDE_HAILING_PROVIDERS.has(String(provider || '').toLowerCase())) {
    return 'Transportation';
  }
  if (!merchant) return '';
  if (TRANSPORTATION_KEYWORD_PATTERN.test(merchant)) return 'Transportation';
  if (UTILITIES_KEYWORD_PATTERN.test(merchant)) return 'Utilities';
  return '';
}

function computeDedupHash({ userId, parsed, sender, receivedAt }) {
  if (parsed.externalTxId) {
    return crypto
      .createHash('sha256')
      .update(`${String(userId)}|${parsed.provider}|tx|${parsed.externalTxId}`)
      .digest('hex');
  }
  const refMs = receivedAt ? new Date(receivedAt).getTime() : Date.now();
  const bucket = Math.floor((Number.isFinite(refMs) ? refMs : Date.now()) / DEDUP_WINDOW_MS);
  const key = [
    String(userId),
    parsed.provider || 'generic',
    parsed.last4 || String(sender || '').toLowerCase(),
    String(parsed.amountInPiastres),
    (parsed.merchant || '').toLowerCase().slice(0, 60),
    String(bucket),
  ].join('|');
  return crypto.createHash('sha256').update(key).digest('hex');
}

async function matchAccountOrCard(userId, parsed) {
  // 1. Primary match: exact 4-digit last4 across CreditCard and BankAccount
  if (parsed.last4) {
    const [card, bankAcc] = await Promise.all([
      CreditCard.findOne({ user: userId, deletedAt: null, last4: parsed.last4 }).select('_id name').lean(),
      BankAccount.findOne({ user: userId, deletedAt: null, isArchived: false, last4: parsed.last4 })
        .select('_id name accountType legacyBucket')
        .lean(),
    ]);

    if (card) {
      return {
        matchedTargetType: 'CreditCard',
        matchedCreditCardId: card._id,
        matchedBankAccountId: null,
        paymentMethodHint: 'Credit Card',
      };
    }
    if (bankAcc) {
      return {
        matchedTargetType: 'BankAccount',
        matchedCreditCardId: null,
        matchedBankAccountId: bankAcc._id,
        paymentMethodHint: bankAcc.accountType === 'EWallet' ? 'Prepaid' : bankAcc.accountType,
      };
    }
  }

  // 2. Fallback match by provider / accountTypeHint (e.g. Vodafone Cash, InstaPay, Telda, Fawry without last4)
  if (parsed.accountTypeHint === 'CreditCard') {
    const cards = await CreditCard.find({ user: userId, deletedAt: null }).select('_id name').limit(2).lean();
    if (cards.length === 1) {
      return {
        matchedTargetType: 'CreditCard',
        matchedCreditCardId: cards[0]._id,
        matchedBankAccountId: null,
        paymentMethodHint: 'Credit Card',
      };
    }
  }

  const accounts = await BankAccount.find({ user: userId, deletedAt: null, isArchived: false })
    .select('_id name accountType legacyBucket isDefault')
    .lean();

  if (parsed.provider === 'vodafone_cash') {
    const vfAcc =
      accounts.find((a) => a.accountType === 'EWallet' && /vodafone|فودافون/i.test(a.name)) ||
      accounts.find((a) => a.accountType === 'EWallet');
    if (vfAcc) {
      return {
        matchedTargetType: 'BankAccount',
        matchedCreditCardId: null,
        matchedBankAccountId: vfAcc._id,
        paymentMethodHint: 'Prepaid',
      };
    }
  } else if (parsed.provider === 'telda') {
    const teldaAcc = accounts.find((a) => /telda|تيلدا/i.test(a.name));
    if (teldaAcc) {
      return {
        matchedTargetType: 'BankAccount',
        matchedCreditCardId: null,
        matchedBankAccountId: teldaAcc._id,
        paymentMethodHint: 'Prepaid',
      };
    }
  } else if (parsed.provider === 'fawry') {
    const fawryAcc = accounts.find((a) => /fawry|فوري/i.test(a.name));
    if (fawryAcc) {
      return {
        matchedTargetType: 'BankAccount',
        matchedCreditCardId: null,
        matchedBankAccountId: fawryAcc._id,
        paymentMethodHint: 'Prepaid',
      };
    }
  } else if (parsed.accountTypeHint === 'Cash') {
    const defaultCash =
      accounts.find((a) => a.accountType === 'Cash' && a.isDefault) ||
      accounts.find((a) => a.accountType === 'Cash');
    if (defaultCash) {
      return {
        matchedTargetType: 'BankAccount',
        matchedCreditCardId: null,
        matchedBankAccountId: defaultCash._id,
        paymentMethodHint: 'Cash',
      };
    }
  } else if (parsed.accountTypeHint === 'Prepaid') {
    const defaultPrepaid =
      accounts.find((a) => a.accountType === 'Prepaid' && a.isDefault) ||
      accounts.find((a) => a.accountType === 'Prepaid');
    if (defaultPrepaid) {
      return {
        matchedTargetType: 'BankAccount',
        matchedCreditCardId: null,
        matchedBankAccountId: defaultPrepaid._id,
        paymentMethodHint: 'Prepaid',
      };
    }
  } else if (parsed.provider === 'instapay' || parsed.accountTypeHint === 'Bank') {
    const defaultBank =
      accounts.find((a) => a.accountType === 'Bank' && a.isDefault) ||
      accounts.find((a) => a.accountType === 'Bank');
    if (defaultBank) {
      return {
        matchedTargetType: 'BankAccount',
        matchedCreditCardId: null,
        matchedBankAccountId: defaultBank._id,
        paymentMethodHint: 'Bank',
      };
    }
  }

  return {
    matchedTargetType: null,
    matchedCreditCardId: null,
    matchedBankAccountId: null,
    paymentMethodHint: 'Bank',
  };
}

/**
 * Generates (or rotates) a scoped SMS Ingest Token for a manager/admin user.
 * Returns the plaintext token ONCE; stores only its SHA-256 hash.
 */
async function generateIngestToken({ userId, canModify, requestId = null }) {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const plaintextToken = generatePlaintextIngestToken();
  const tokenHash = hashIngestToken(plaintextToken);
  const now = new Date();

  await User.findByIdAndUpdate(userId, {
    $set: {
      smsIngestTokenHash: tokenHash,
      smsIngestTokenCreatedAt: now,
    },
  });

  logger.info(
    { event: 'sms_ingest_token_generated', userId: String(userId), requestId },
    'Generated new scoped SMS ingest token'
  );

  return {
    token: plaintextToken,
    createdAt: now.toISOString(),
  };
}

async function getIngestTokenStatus({ userId }) {
  const user = await User.findById(userId)
    .select('smsIngestTokenHash smsIngestTokenCreatedAt')
    .lean();

  return {
    enabled: Boolean(user?.smsIngestTokenHash),
    createdAt: user?.smsIngestTokenCreatedAt || null,
  };
}

async function revokeIngestToken({ userId, canModify, requestId = null }) {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  await User.findByIdAndUpdate(userId, {
    $set: {
      smsIngestTokenHash: null,
      smsIngestTokenCreatedAt: null,
    },
  });

  logger.info(
    { event: 'sms_ingest_token_revoked', userId: String(userId), requestId },
    'Revoked scoped SMS ingest token'
  );

  return { enabled: false };
}

/**
 * Ingests an incoming SMS or mobile app notification from MacroDroid / Tasker.
 * Never logs `rawBody` or plaintext tokens (R12).
 */
async function ingestMessage({ userId, payload, requestId = null }) {
  const { source = 'sms', sender = '', appName = '', body, receivedAt } = payload;

  const parseResult = parseSmsMessage({ body, sender, appName, receivedAt });
  if (parseResult.status === 'ignored' || !parseResult.parsed) {
    logger.info(
      {
        event: 'sms_ingest_ignored',
        userId: String(userId),
        requestId,
        source,
        ignoreReason: parseResult.ignoreReason,
      },
      'Ignored non-transaction SMS/notification'
    );
    return {
      status: 'ignored',
      ignoreReason: parseResult.ignoreReason,
    };
  }

  const parsed = parseResult.parsed;
  const dedupHash = computeDedupHash({ userId, parsed, sender, receivedAt });

  const existing = await PendingSmsTransaction.findOne({
    user: userId,
    dedupHash,
  })
    .select('_id status')
    .lean();

  if (existing) {
    logger.info(
      {
        event: 'sms_ingest_duplicate',
        userId: String(userId),
        requestId,
        source,
        parserTemplate: parsed.template,
        pendingId: String(existing._id),
      },
      'Deduplicated incoming SMS/notification'
    );
    return {
      status: 'duplicate',
      duplicate: true,
      id: String(existing._id),
      reviewUrl: `/expenditures/sms-inbox?review=${existing._id}`,
    };
  }

  const [matchInfo, rules] = await Promise.all([
    matchAccountOrCard(userId, parsed),
    CategorizationRule.find({ user: userId, isActive: true, deletedAt: null }).lean(),
  ]);

  const ruleMatch = evaluateRules(
    {
      description: parsed.merchant,
      merchant: parsed.merchant,
      paymentMethod: matchInfo.paymentMethodHint,
    },
    rules
  );

  const pendingDoc = await PendingSmsTransaction.create({
    user: userId,
    source,
    sender,
    appName,
    rawBody: body,
    dedupHash,
    status: 'pending',
    parsed,
    matchedTargetType: matchInfo.matchedTargetType,
    matchedCreditCardId: matchInfo.matchedCreditCardId,
    matchedBankAccountId: matchInfo.matchedBankAccountId,
    suggestedCategory: ruleMatch?.category || suggestDefaultCategory(parsed.merchant, parsed.provider),
  });

  logger.info(
    {
      event: 'sms_ingest_queued',
      userId: String(userId),
      requestId,
      source,
      parserTemplate: parsed.template,
      matchedTargetType: matchInfo.matchedTargetType,
      pendingId: String(pendingDoc._id),
    },
    'Queued pending SMS/notification transaction'
  );

  return {
    status: 'queued',
    duplicate: false,
    id: String(pendingDoc._id),
    reviewUrl: `/expenditures/sms-inbox?review=${pendingDoc._id}`,
  };
}

async function listPending({ userId, status = 'pending', limit = 50 }) {
  const query = { user: userId };
  if (status && status !== 'all') {
    query.status = status;
  }

  const sortOrder =
    status === 'approved' || status === 'dismissed'
      ? { reviewedAt: -1, createdAt: -1 }
      : { createdAt: -1 };

  return PendingSmsTransaction.find(query)
    .sort(sortOrder)
    .limit(limit)
    .populate('matchedCreditCardId', 'name bank last4')
    .populate('matchedBankAccountId', 'name accountType legacyBucket last4')
    .lean();
}

async function getPendingCount({ userId }) {
  const count = await PendingSmsTransaction.countDocuments({
    user: userId,
    status: 'pending',
  });
  return { count };
}

/**
 * Atomically approves a PendingSmsTransaction, logging it to either CreditCard
 * (via CardTransaction + optional linked Expenditure) or BankAccount (via ledgerService.createExpenditure),
 * and immediately clears `rawBody` for privacy (R8).
 */
async function approvePending({ userId, id, data, userRole = 'manager', canModify, requestId = null }) {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const existing = await PendingSmsTransaction.findOne({ _id: id, user: userId }).lean();
  if (!existing) {
    throw new NotFoundError('Pending SMS transaction not found');
  }
  if (existing.status !== 'pending') {
    throw new ConflictError(`Pending SMS transaction is already ${existing.status}`);
  }

  const finalDescription = data.notes
    ? `${data.description} — ${data.notes}`.slice(0, 200)
    : data.description;

  if (data.targetType === 'CreditCard') {
    const result = await executeInTransaction(async (session) => {
      const lockedPending = await withSession(
        PendingSmsTransaction.findOneAndUpdate(
          { _id: id, user: userId, status: 'pending' },
          {
            $set: {
              status: 'approved',
              rawBody: null,
              reviewedAt: new Date(),
              loggedTargetType: 'CreditCard',
              expiresAt: null,
            },
          },
          { returnDocument: 'after' }
        ),
        session
      );
      if (!lockedPending) {
        throw new ConflictError('Pending SMS transaction has already been processed');
      }

      const card = await withSession(
        CreditCard.findOne({ _id: data.creditCardId, user: userId, deletedAt: null }),
        session
      );
      if (!card) {
        throw new NotFoundError('Selected credit card not found');
      }

      const txPayload = {
        user: userId,
        card: card._id,
        description: finalDescription,
        category: data.category || 'Other',
        amount: data.amount,
        amountInPiastres: toPiastres(data.amount),
        currency: data.currency || 'EGP',
        foreignAmount: data.currency && data.currency !== 'EGP' ? (data.foreignAmount || null) : null,
        exchangeRateSnapshot: 1,
        date: new Date(data.date),
        type: data.cardTxType || 'Purchase',
        createExpenditure: data.createExpenditure !== false,
        status: 'Due',
        paidAmount: 0,
        paidAmountInPiastres: 0,
      };

      if (txPayload.type === 'Installment' && data.installmentMonths) {
        const monthlyPrincipal = data.amount / data.installmentMonths;
        txPayload.installmentDetails = {
          months: data.installmentMonths,
          monthlyPrincipal,
          monthlyPrincipalInPiastres: toPiastres(monthlyPrincipal),
          interest: data.installmentInterest || 0,
          interestInPiastres: toPiastres(data.installmentInterest || 0),
        };
      }

      const cardTx = new CardTransaction(txPayload);
      await cardTx.save({ session });
      await createExpenditureFromCardTransaction(cardTx, card, userId, session);

      lockedPending.loggedRecordId = cardTx._id;
      await lockedPending.save({ session });

      return { pending: lockedPending.toObject(), cardTransaction: cardTx.toObject() };
    }, { userId });

    logger.info(
      {
        event: 'sms_ingest_approved',
        userId: String(userId),
        requestId,
        pendingId: String(id),
        targetType: 'CreditCard',
      },
      'Approved pending SMS transaction to CreditCard'
    );

    return result;
  }

  // Expenditure (Bank / Cash / Prepaid / EWallet — W, T, S, or na transfer)
  let resolvedPaymentMethod = data.paymentMethod || 'Bank';
  let fromAccount;
  let toAccount;

  if (data.bankAccountId) {
    const srcAcc = await BankAccount.findOne({ _id: data.bankAccountId, user: userId, deletedAt: null })
      .select('accountType legacyBucket')
      .lean();
    if (!srcAcc) {
      throw new NotFoundError('Selected source account not found');
    }
    const bucketToLabel = { bank: 'Bank', cash: 'Cash', prepaid: 'Prepaid' };
    resolvedPaymentMethod = bucketToLabel[srcAcc.legacyBucket] || 'Bank';
    fromAccount = resolvedPaymentMethod;
  }

  if (data.transactionType === 'na' && data.toBankAccountId) {
    const dstAcc = await BankAccount.findOne({ _id: data.toBankAccountId, user: userId, deletedAt: null })
      .select('accountType legacyBucket')
      .lean();
    if (!dstAcc) {
      throw new NotFoundError('Selected destination account not found');
    }
    const bucketToLabel = { bank: 'Bank', cash: 'Cash', prepaid: 'Prepaid' };
    toAccount = bucketToLabel[dstAcc.legacyBucket] || 'Bank';
  }

  const expenditureData = {
    date: data.date,
    transactionType: data.transactionType || 'W',
    transactionValue: data.amount,
    paymentMethod: resolvedPaymentMethod,
    categories: [data.category || 'Other'],
    description: finalDescription,
    currency: 'EGP',
    bankAccountId: data.bankAccountId,
    ...(data.transactionType === 'na'
      ? { fromAccount, toAccount, toBankAccountId: data.toBankAccountId }
      : {}),
  };

  let updatedPending = null;
  const expenditure = await ledgerService.createExpenditure({
    userId,
    data: expenditureData,
    userRole,
    canModify,
    onBeforeCommit: async (session, createdExp) => {
      const lockedPending = await withSession(
        PendingSmsTransaction.findOneAndUpdate(
          { _id: id, user: userId, status: 'pending' },
          {
            $set: {
              status: 'approved',
              rawBody: null,
              reviewedAt: new Date(),
              loggedTargetType: 'Expenditure',
              loggedRecordId: createdExp._id,
              expiresAt: null,
            },
          },
          { returnDocument: 'after' }
        ),
        session
      );
      if (!lockedPending) {
        throw new ConflictError('Pending SMS transaction has already been processed');
      }
      updatedPending = lockedPending.toObject();
    },
  });

  logger.info(
    {
      event: 'sms_ingest_approved',
      userId: String(userId),
      requestId,
      pendingId: String(id),
      targetType: 'Expenditure',
      transactionType: expenditureData.transactionType,
    },
    'Approved pending SMS transaction to Expenditure'
  );

  return {
    pending: updatedPending,
    expenditure: expenditure.toObject ? expenditure.toObject() : expenditure,
  };
}

/**
 * Dismisses a PendingSmsTransaction and immediately clears `rawBody` for privacy (R9).
 */
async function dismissPending({ userId, id, canModify, requestId = null }) {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const updated = await PendingSmsTransaction.findOneAndUpdate(
    { _id: id, user: userId, status: 'pending' },
    {
      $set: {
        status: 'dismissed',
        rawBody: null,
        reviewedAt: new Date(),
        expiresAt: null,
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    const exists = await PendingSmsTransaction.findOne({ _id: id, user: userId }).select('status').lean();
    if (!exists) {
      throw new NotFoundError('Pending SMS transaction not found');
    }
    throw new ConflictError(`Pending SMS transaction is already ${exists.status}`);
  }

  logger.info(
    { event: 'sms_ingest_dismissed', userId: String(userId), requestId, pendingId: String(id) },
    'Dismissed pending SMS transaction'
  );

  return updated;
}

module.exports = {
  generateIngestToken,
  getIngestTokenStatus,
  revokeIngestToken,
  ingestMessage,
  listPending,
  getPendingCount,
  approvePending,
  dismissPending,
};
