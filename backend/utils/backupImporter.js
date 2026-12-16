// backend/utils/backupImporter.js
const mongoose = require('mongoose');
const { EJSON } = require('bson');
const { BadRequestError } = require('./errors');
const { COLLECTIONS_TO_EXPORT, BLOCKED_COLLECTIONS, sanitizeBackupUserDoc } = require('./backupExporter');
const { safeToPiastres } = require('./piastreDualWrite');
const { fromPiastres } = require('./currencyUtils');
const { resolveLiquidBalanceInPiastres } = require('./ledgerHelpers');
const { DEFAULT_ACCOUNTS_BLUEPRINT } = require('../services/bankAccountService');
const { logger } = require('./logger');

/**
 * Phase A2-4b (AUD2-DB-008):
 * Computes missing integer `*InPiastres` fields on legacy backup documents before insertion.
 */
function normalizeBackupDocPiastres(collName, doc) {
  if (!doc || typeof doc !== 'object') return doc;
  const out = { ...doc };

  const fillIfMissing = (obj, sourceKey, targetKey) => {
    if (obj[sourceKey] !== undefined && obj[sourceKey] !== null && (obj[targetKey] === undefined || obj[targetKey] === null)) {
      obj[targetKey] = safeToPiastres(obj[sourceKey]);
    }
  };

  switch (collName) {
    case 'bankaccounts':
      fillIfMissing(out, 'currentBalance', 'currentBalanceInPiastres');
      break;
    case 'budgets':
    case 'recurringsuggestions':
      fillIfMissing(out, 'amount', 'amountInPiastres');
      break;
    case 'expenditures':
      fillIfMissing(out, 'transactionValue', 'transactionValueInPiastres');
      if (Array.isArray(out.splits)) {
        out.splits = out.splits.map((s) => {
          if (!s || typeof s !== 'object') return s;
          const next = { ...s };
          fillIfMissing(next, 'amount', 'amountInPiastres');
          return next;
        });
      }
      break;
    case 'paychecks':
      fillIfMissing(out, 'grossSalary', 'grossSalaryInPiastres');
      fillIfMissing(out, 'netPay', 'netPayInPiastres');
      fillIfMissing(out, 'martyrsFund', 'martyrsFundInPiastres');
      fillIfMissing(out, 'priorYtdGross', 'priorYtdGrossInPiastres');
      fillIfMissing(out, 'cumulativeYtdGross', 'cumulativeYtdGrossInPiastres');
      if (Array.isArray(out.components)) {
        out.components = out.components.map((c) => {
          if (!c || typeof c !== 'object') return c;
          const next = { ...c };
          fillIfMissing(next, 'value', 'valueInPiastres');
          return next;
        });
      }
      if (out.taxDetails && typeof out.taxDetails === 'object') {
        out.taxDetails = { ...out.taxDetails };
        fillIfMissing(out.taxDetails, 'taxableIncome', 'taxableIncomeInPiastres');
        fillIfMissing(out.taxDetails, 'expectedTax', 'expectedTaxInPiastres');
        fillIfMissing(out.taxDetails, 'actualTax', 'actualTaxInPiastres');
      }
      if (out.insuranceDetails && typeof out.insuranceDetails === 'object') {
        out.insuranceDetails = { ...out.insuranceDetails };
        fillIfMissing(out.insuranceDetails, 'insurableIncome', 'insurableIncomeInPiastres');
        fillIfMissing(out.insuranceDetails, 'expectedEmployeeShare', 'expectedEmployeeShareInPiastres');
        fillIfMissing(out.insuranceDetails, 'actualEmployeeShare', 'actualEmployeeShareInPiastres');
        fillIfMissing(out.insuranceDetails, 'expectedEmployerShare', 'expectedEmployerShareInPiastres');
        fillIfMissing(out.insuranceDetails, 'actualEmployerShare', 'actualEmployerShareInPiastres');
      }
      break;
    case 'salaryprofiles':
      if (Array.isArray(out.components)) {
        out.components = out.components.map((c) => {
          if (!c || typeof c !== 'object') return c;
          const next = { ...c };
          if (next.valueInPiastres === undefined || next.valueInPiastres === null) {
            next.valueInPiastres = next.type === 'percentage' ? 0 : safeToPiastres(next.value);
          }
          return next;
        });
      }
      break;
    case 'cardtransactions':
      fillIfMissing(out, 'amount', 'amountInPiastres');
      fillIfMissing(out, 'paidAmount', 'paidAmountInPiastres');
      if (out.installmentDetails && typeof out.installmentDetails === 'object') {
        out.installmentDetails = { ...out.installmentDetails };
        fillIfMissing(out.installmentDetails, 'monthlyPrincipal', 'monthlyPrincipalInPiastres');
        fillIfMissing(out.installmentDetails, 'interest', 'interestInPiastres');
      }
      break;
    case 'socialinsurances':
      fillIfMissing(out, 'maxInsurableIncome', 'maxInsurableIncomeInPiastres');
      fillIfMissing(out, 'minInsurableIncome', 'minInsurableIncomeInPiastres');
      fillIfMissing(out, 'registeredIncome', 'registeredIncomeInPiastres');
      break;
    case 'taxbrackets':
      fillIfMissing(out, 'personalExemption', 'personalExemptionInPiastres');
      if (Array.isArray(out.brackets)) {
        out.brackets = out.brackets.map((b) => {
          if (!b || typeof b !== 'object') return b;
          const next = { ...b };
          fillIfMissing(next, 'from', 'fromInPiastres');
          fillIfMissing(next, 'to', 'toInPiastres');
          return next;
        });
      }
      break;
    default:
      break;
  }

  return out;
}

/**
 * Detects whether the current MongoDB deployment supports multi-document transactions
 */
async function detectTransactionSupport() {
  if (mongoose.connection._supportsTransactions !== undefined) {
    return mongoose.connection._supportsTransactions;
  }
  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    const supported = Boolean(hello.setName || hello.msg === 'isdbgrid');
    mongoose.connection._supportsTransactions = supported;
    return supported;
  } catch {
    mongoose.connection._supportsTransactions = false;
    return false;
  }
}

/**
 * Drops stale _pre_restore_* temporary collections older than 24 hours
 */
async function cleanupStaleRestoreCollections(db) {
  try {
    const collections = await db.listCollections().toArray();
    const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;

    for (const coll of collections) {
      if (coll.name.includes('_pre_restore_')) {
        const parts = coll.name.split('_pre_restore_');
        const timestamp = parseInt(parts[parts.length - 1], 10);
        if (!isNaN(timestamp) && timestamp < oneDayAgo) {
          await db.collection(coll.name).drop().catch(() => {});
        }
      }
    }
  } catch (err) {
    logger.warn({ module: 'backupImporter', err }, 'Failed to clean up stale restore collections');
  }
}

/**
 * Parses and validates raw upload buffer
 */
function parseAndValidateBackupBuffer(fileBuffer) {
  if (!fileBuffer || fileBuffer.length === 0) {
    throw new BadRequestError('Uploaded backup file is empty');
  }

  // Content sniffing: verify first non-whitespace byte is ASCII '{' (0x7b)
  let offset = 0;
  while (offset < fileBuffer.length && (fileBuffer[offset] === 0x20 || fileBuffer[offset] === 0x09 || fileBuffer[offset] === 0x0a || fileBuffer[offset] === 0x0d)) {
    offset++;
  }
  if (offset >= fileBuffer.length || fileBuffer[offset] !== 0x7b) {
    throw new BadRequestError(
      'Import requires EJSON format. Please use "Export → JSON" and upload the .json file, not the .xlsx file.'
    );
  }

  let parsed;
  try {
    const jsonString = fileBuffer.toString('utf-8');
    parsed = EJSON.parse(jsonString);
  } catch (err) {
    throw new BadRequestError(`Invalid JSON/EJSON structure: ${err.message}`);
  }

  if (!parsed || typeof parsed !== 'object' || !parsed.version || !parsed.data || typeof parsed.data !== 'object') {
    throw new BadRequestError('Invalid backup format. Expected { version, exportedAt, data }.');
  }

  return parsed;
}

/**
 * Normalizes collection keys and validates against whitelist and blocklist
 */
function normalizeAndValidateCollections(parsedData, allowUsers = false) {
  const normalizedData = {};

  for (const [rawKey, docs] of Object.entries(parsedData)) {
    const key = rawKey.toLowerCase();

    if (BLOCKED_COLLECTIONS.includes(key)) {
      throw new BadRequestError(
        `Backup contains a blocked collection: "${rawKey}". Refusing to import.`
      );
    }

    if (!COLLECTIONS_TO_EXPORT.includes(key)) {
      throw new BadRequestError(
        `Unknown collection in backup: "${rawKey}". Aborting to prevent data corruption.`
      );
    }

    if (!Array.isArray(docs)) {
      throw new BadRequestError(
        `Invalid data format for collection "${rawKey}". Expected an array of documents.`
      );
    }

    normalizedData[key] =
      key === 'users'
        ? docs.map(sanitizeBackupUserDoc)
        : docs.map((d) => normalizeBackupDocPiastres(key, d));
  }

  // Option C: if allowUsers is not explicitly true, omit users collection
  if (!allowUsers && normalizedData.users) {
    delete normalizedData.users;
  }

  // Audit v3 R6a-5 / MINOR-2: Pre-Phase-3 backups lacking `bankaccounts` must nullify
  // any dangling Expenditure account refs so auto-seeded default accounts reconcile cleanly.
  const hasBankAccountsInBackup = Object.prototype.hasOwnProperty.call(
    normalizedData,
    'bankaccounts'
  );
  if (!hasBankAccountsInBackup && Array.isArray(normalizedData.expenditures)) {
    normalizedData.expenditures = normalizedData.expenditures.map((exp) => ({
      ...exp,
      bankAccountId: null,
      toBankAccountId: null,
    }));
  }

  return normalizedData;
}

/**
 * Core import engine restoring collections from EJSON backup
 */
async function importBackupBuffer(fileBuffer, { dryRun = false, allowUsers = false, userId = null } = {}) {
  const db = mongoose.connection.db;
  const parsed = parseAndValidateBackupBuffer(fileBuffer);
  const normalizedData = normalizeAndValidateCollections(parsed.data, allowUsers);

  // Clean up stale pre-restore backup collections
  await cleanupStaleRestoreCollections(db);

  const report = {};
  for (const [collName, docs] of Object.entries(normalizedData)) {
    const currentCount = await db.collection(collName).countDocuments();
    report[collName] = {
      willDelete: currentCount,
      willInsert: docs.length,
    };
  }

  if (dryRun) {
    return {
      dryRun: true,
      allowUsers: Boolean(allowUsers),
      collections: report,
    };
  }

  const timestamp = Date.now();
  const supportsTransactions = await detectTransactionSupport();

  logger.info(
    {
      module: 'backupImporter',
      userId: userId ? String(userId) : null,
      transactionSupport: supportsTransactions,
      collections: Object.keys(normalizedData),
      allowUsers: Boolean(allowUsers),
    },
    'Starting backup import'
  );

  const hasBankAccountsInBackup = Object.prototype.hasOwnProperty.call(
    normalizedData,
    'bankaccounts'
  );

  const buildPrePhase3DefaultAccountDocs = () => {
    const idMap = new Map();
    const latestExpByUser = new Map();

    if (Array.isArray(normalizedData.expenditures)) {
      for (const exp of normalizedData.expenditures) {
        if (!exp || !exp.user) continue;
        const key = String(exp.user);
        idMap.set(key, exp.user);
        if (exp.deletedAt) continue;

        const prev = latestExpByUser.get(key);
        if (!prev) {
          latestExpByUser.set(key, exp);
          continue;
        }
        const currTime = exp.date ? new Date(exp.date).getTime() : 0;
        const prevTime = prev.date ? new Date(prev.date).getTime() : 0;
        if (
          currTime > prevTime ||
          (currTime === prevTime && String(exp._id || '').localeCompare(String(prev._id || '')) > 0)
        ) {
          latestExpByUser.set(key, exp);
        }
      }
    }
    if (Array.isArray(normalizedData.users)) {
      for (const u of normalizedData.users) {
        if (u && u._id) {
          idMap.set(String(u._id), u._id);
        }
      }
    }

    const now = new Date();
    const docs = [];
    for (const [key, tenantUserId] of idMap.entries()) {
      const latestDoc = latestExpByUser.get(key) || null;
      const balances = {
        bank: resolveLiquidBalanceInPiastres(latestDoc, 'bank'),
        cash: resolveLiquidBalanceInPiastres(latestDoc, 'cash'),
        prepaid: resolveLiquidBalanceInPiastres(latestDoc, 'prepaid'),
      };
      for (const bp of DEFAULT_ACCOUNTS_BLUEPRINT) {
        const piastres = balances[bp.legacyBucket] || 0;
        docs.push({
          _id: new mongoose.Types.ObjectId(),
          user: tenantUserId,
          name: bp.name,
          accountType: bp.accountType,
          legacyBucket: bp.legacyBucket,
          institution: '',
          last4: '',
          currentBalanceInPiastres: piastres,
          currentBalance: fromPiastres(piastres),
          isDefault: true,
          isArchived: false,
          notes: '',
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    return docs;
  };

  if (supportsTransactions) {
    // ----------------------------------------------------
    // Replica Set Path: ACID Transaction
    // ----------------------------------------------------
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        for (const [collName, docs] of Object.entries(normalizedData)) {
          const coll = db.collection(collName);
          await coll.deleteMany({}, { session });
          if (docs.length > 0) {
            await coll.insertMany(docs, { session, ordered: true });
          }
        }

        if (!hasBankAccountsInBackup) {
          const bankAccColl = db.collection('bankaccounts');
          await bankAccColl.deleteMany({}, { session });
          const seedDocs = buildPrePhase3DefaultAccountDocs();
          if (seedDocs.length > 0) {
            await bankAccColl.insertMany(seedDocs, { session, ordered: true });
          }
        }
      });
    } finally {
      await session.endSession();
    }
  } else {
    // ----------------------------------------------------
    // Standalone Fallback: Staging Swap with Index Preservation
    // ----------------------------------------------------
    const modifiedCollections = [];

    try {
      for (const [collName, docs] of Object.entries(normalizedData)) {
        const coll = db.collection(collName);
        const tempRestoreName = `${collName}_restore_${timestamp}`;
        const preRestoreBackupName = `${collName}_pre_restore_${timestamp}`;

        // 1. Capture existing indexes before swap (excluding default _id_)
        let originalIndexes = [];
        try {
          originalIndexes = (await coll.indexes()).filter((i) => i.name !== '_id_');
        } catch {
          originalIndexes = [];
        }

        // 2. Stage documents into temp collection
        const tempColl = db.collection(tempRestoreName);
        if (docs.length > 0) {
          await tempColl.insertMany(docs);
        }

        // 3. Rename active to backup
        let hasActiveCollection = true;
        try {
          await coll.rename(preRestoreBackupName);
        } catch {
          hasActiveCollection = false;
        }

        // 4. Rename temp to active
        await tempColl.rename(collName);

        // 5. Recreate captured indexes on new active collection
        for (const idx of originalIndexes) {
          try {
            const options = {};
            if (idx.unique) options.unique = true;
            if (idx.sparse) options.sparse = true;
            if (idx.name) options.name = idx.name;
            await coll.createIndex(idx.key, options);
          } catch (idxErr) {
            logger.warn(
              { module: 'backupImporter', indexName: idx.name, collName, err: idxErr },
              'Could not recreate index after backup import'
            );
          }
        }

        modifiedCollections.push({ collName, preRestoreBackupName, hasActiveCollection });
      }

      // Drop pre-restore backups after full success
      for (const mod of modifiedCollections) {
        if (mod.hasActiveCollection) {
          await db.collection(mod.preRestoreBackupName).drop().catch(() => {});
        }
      }

      if (!hasBankAccountsInBackup) {
        const bankAccColl = db.collection('bankaccounts');
        await bankAccColl.deleteMany({});
        const seedDocs = buildPrePhase3DefaultAccountDocs();
        if (seedDocs.length > 0) {
          await bankAccColl.insertMany(seedDocs);
        }
      }
    } catch (swapErr) {
      // Rollback staging swap on failure
      for (const mod of modifiedCollections) {
        try {
          await db.collection(mod.collName).drop().catch(() => {});
          if (mod.hasActiveCollection) {
            await db.collection(mod.preRestoreBackupName).rename(mod.collName);
          }
        } catch (rollbackErr) {
          logger.error(
            { module: 'backupImporter', collName: mod.collName, err: rollbackErr },
            'FATAL: Staging rollback failed during backup import'
          );
        }
      }
      throw swapErr;
    }
  }

  return {
    success: true,
    dryRun: false,
    allowUsers: Boolean(allowUsers),
    collections: report,
  };
}

module.exports = {
  detectTransactionSupport,
  parseAndValidateBackupBuffer,
  normalizeBackupDocPiastres,
  normalizeAndValidateCollections,
  importBackupBuffer,
};
