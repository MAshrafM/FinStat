// backend/services/statementImportService.js
const { Readable } = require('stream');
const path = require('path');
const csvParser = require('csv-parser');
const ExcelJS = require('exceljs');
const Expenditure = require('../models/Expenditure');
const CategorizationRule = require('../models/CategorizationRule');
const { evaluateRules } = require('../utils/ruleEngine');
const {
  calculateSignedDeltas,
  executeInTransaction,
  acquireUserLedgerLock,
  resolveLiquidBalanceInPiastres,
} = require('../utils/ledgerHelpers');
const { applyAccountDeltas } = require('./bankAccountService');
const { assertNotMaintenanceReadOnly } = require('../middleware/maintenanceMode');
const { toPiastres, fromPiastres } = require('../utils/currencyUtils');
const { BadRequestError, ForbiddenError } = require('../utils/errors');
const { logger } = require('../utils/logger');

const MAX_IMPORT_ROWS = 200;
const MAX_SCAN_ROWS = 2000;
const ALLOWED_PAYMENT_METHODS = ['Bank', 'Cash', 'Prepaid', 'Credit Card'];

const HEADER_ALIASES = {
  date: ['date', 'transaction date', 'posting date', 'value date', 'tx date'],
  description: ['description', 'details', 'merchant', 'narration', 'memo', 'particulars', 'title'],
  amount: ['amount', 'value', 'transaction value', 'egp', 'amount (egp)', 'total'],
  debit: ['debit', 'withdrawal', 'outflow', 'paid out', 'dr'],
  credit: ['credit', 'deposit', 'inflow', 'paid in', 'cr'],
  paymentMethod: ['payment method', 'paymentmethod', 'account', 'source', 'method'],
  category: ['category', 'categories', 'tag'],
  type: ['type', 'transaction type', 'transactiontype', 'tx type', 'dr/cr'],
};

const normalizeHeader = (h) =>
  String(h || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

const normalizeDescription = (desc) =>
  String(desc || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

const toUtcDateKey = (dateVal) => {
  const d = new Date(dateVal);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const parseToMiddayUtc = (dateInput) => {
  if (dateInput instanceof Date && !Number.isNaN(dateInput.getTime())) {
    return new Date(
      Date.UTC(dateInput.getUTCFullYear(), dateInput.getUTCMonth(), dateInput.getUTCDate(), 12, 0, 0, 0)
    );
  }
  const str = String(dateInput || '').trim();
  if (!str) return null;

  // Handle DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return new Date(Date.UTC(year, month - 1, day, 12, 0, 0, 0));
    }
  }

  // Handle YYYY-MM-DD (or full ISO)
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(
    Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate(), 12, 0, 0, 0)
  );
};

const parseNumericAmount = (raw) => {
  if (raw === undefined || raw === null || raw === '') return NaN;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  const cleaned = String(raw)
    .replace(/EGP|USD|EUR|GBP|,|\s/gi, '')
    .replace(/^\((.+)\)$/, '-$1')
    .trim();
  if (!cleaned) return NaN;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
};

const normalizePaymentMethod = (raw) => {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'cash') return 'Cash';
  if (val === 'prepaid') return 'Prepaid';
  if (val === 'credit card' || val === 'credit' || val === 'card') return 'Credit Card';
  return 'Bank';
};

const resolveColumnMap = (headers) => {
  const map = {};
  for (const original of headers) {
    const norm = normalizeHeader(original);
    for (const [canonical, aliases] of Object.entries(HEADER_ALIASES)) {
      if (!map[canonical] && aliases.includes(norm)) {
        map[canonical] = original;
      }
    }
  }
  return map;
};

const normalizeRawRecord = (rawRecord, colMap, rowIndex) => {
  const rawDate = colMap.date ? rawRecord[colMap.date] : undefined;
  const parsedDate = parseToMiddayUtc(rawDate);
  if (!parsedDate) {
    return null;
  }

  const rawDesc = colMap.description ? rawRecord[colMap.description] : '';
  const description = String(rawDesc || '').trim().slice(0, 500) || 'Imported Transaction';

  let transactionType = 'W';
  let transactionValue = NaN;

  const debitVal = colMap.debit ? parseNumericAmount(rawRecord[colMap.debit]) : NaN;
  const creditVal = colMap.credit ? parseNumericAmount(rawRecord[colMap.credit]) : NaN;
  const amountVal = colMap.amount ? parseNumericAmount(rawRecord[colMap.amount]) : NaN;

  if (Number.isFinite(debitVal) && Math.abs(debitVal) > 0) {
    transactionType = 'W';
    transactionValue = Math.abs(debitVal);
  } else if (Number.isFinite(creditVal) && Math.abs(creditVal) > 0) {
    transactionType = 'T';
    transactionValue = Math.abs(creditVal);
  } else if (Number.isFinite(amountVal) && Math.abs(amountVal) > 0) {
    const rawType = colMap.type ? String(rawRecord[colMap.type] || '').trim().toLowerCase() : '';
    if (['t', 'credit', 'cr', 'deposit', 'topup', 'top-up', 'inflow'].includes(rawType)) {
      transactionType = 'T';
    } else if (amountVal < 0) {
      transactionType = 'W';
    } else {
      transactionType = 'W';
    }
    transactionValue = Math.abs(amountVal);
  }

  if (!Number.isFinite(transactionValue) || transactionValue <= 0) {
    return null;
  }

  const roundedAmount = Math.round(transactionValue * 100) / 100;
  const paymentMethod = colMap.paymentMethod
    ? normalizePaymentMethod(rawRecord[colMap.paymentMethod])
    : 'Bank';
  const rawCategory = colMap.category ? String(rawRecord[colMap.category] || '').trim().slice(0, 100) : '';

  return {
    rowIndex,
    date: toUtcDateKey(parsedDate),
    dateObj: parsedDate,
    description,
    transactionValue: roundedAmount,
    transactionType,
    paymentMethod: ALLOWED_PAYMENT_METHODS.includes(paymentMethod) ? paymentMethod : 'Bank',
    csvCategory: rawCategory || null,
  };
};

const parseCsvBuffer = (buffer) =>
  new Promise((resolve, reject) => {
    const rawRows = [];
    let headers = [];
    let scanned = 0;
    let truncated = false;

    const stream = Readable.from(buffer).pipe(csvParser());
    stream.on('headers', (hdrs) => {
      headers = hdrs;
    });
    stream.on('data', (row) => {
      scanned += 1;
      if (scanned > MAX_SCAN_ROWS) {
        truncated = true;
        stream.destroy();
        return;
      }
      rawRows.push(row);
    });
    stream.on('error', (err) => reject(new BadRequestError(`Failed to parse CSV file: ${err.message}`)));
    stream.on('close', () => resolve({ headers, rawRows, truncated }));
    stream.on('end', () => resolve({ headers, rawRows, truncated }));
  });

const parseXlsxBuffer = async (buffer) => {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch (err) {
    throw new BadRequestError(`Failed to parse XLSX file: ${err.message}`);
  }

  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    throw new BadRequestError('Uploaded XLSX workbook contains no worksheets');
  }

  let headers = [];
  const rawRows = [];
  let scanned = 0;
  let truncated = false;

  const totalRows = Math.min(worksheet.rowCount, MAX_SCAN_ROWS + 1);
  for (let rowNum = 1; rowNum <= totalRows; rowNum += 1) {
    const row = worksheet.getRow(rowNum);
    const values = row.values;
    if (!Array.isArray(values) || values.length <= 1) continue;

    if (headers.length === 0) {
      headers = values.slice(1).map((cell) => {
        if (cell && typeof cell === 'object' && cell.text) return String(cell.text).trim();
        return String(cell || '').trim();
      });
      continue;
    }

    scanned += 1;
    if (scanned > MAX_SCAN_ROWS) {
      truncated = true;
      break;
    }

    const record = {};
    let hasValue = false;
    headers.forEach((hdr, idx) => {
      if (!hdr) return;
      let cellVal = values[idx + 1];
      if (cellVal && typeof cellVal === 'object' && !(cellVal instanceof Date)) {
        cellVal = cellVal.result !== undefined ? cellVal.result : cellVal.text || '';
      }
      if (cellVal !== undefined && cellVal !== null && String(cellVal).trim() !== '') {
        hasValue = true;
      }
      record[hdr] = cellVal;
    });

    if (hasValue) {
      rawRows.push(record);
      if (rawRows.length >= MAX_IMPORT_ROWS + 1) {
        truncated = true;
        break;
      }
    }
  }

  return { headers, rawRows, truncated };
};

/**
 * Parses an uploaded CSV or XLSX statement buffer into normalized candidate expenditure rows.
 */
const parseStatementBuffer = async (buffer, originalname = '', mimetype = '') => {
  if (!buffer || buffer.length === 0) {
    throw new BadRequestError('Uploaded statement file is empty');
  }

  const ext = path.extname(String(originalname || '')).toLowerCase();
  const isCsv =
    ext === '.csv' ||
    String(mimetype || '').toLowerCase().includes('csv') ||
    String(mimetype || '').toLowerCase() === 'text/plain';
  const isXlsx =
    ext === '.xlsx' ||
    String(mimetype || '').toLowerCase().includes('spreadsheetml');

  if (!isCsv && !isXlsx) {
    throw new BadRequestError('Unsupported file type. Please upload a .csv or .xlsx statement file.');
  }

  const parsed = isXlsx ? await parseXlsxBuffer(buffer) : await parseCsvBuffer(buffer);
  const colMap = resolveColumnMap(parsed.headers);

  if (!colMap.date || (!colMap.amount && !colMap.debit && !colMap.credit)) {
    throw new BadRequestError(
      'Statement file must include a Date column and an Amount (or Debit/Credit) column.'
    );
  }

  const validRows = [];
  let truncated = parsed.truncated;

  for (let i = 0; i < parsed.rawRows.length; i += 1) {
    const normalized = normalizeRawRecord(parsed.rawRows[i], colMap, i + 1);
    if (!normalized) continue;
    if (validRows.length >= MAX_IMPORT_ROWS) {
      truncated = true;
      break;
    }
    validRows.push(normalized);
  }

  if (validRows.length === 0) {
    throw new BadRequestError('No valid transaction rows found in the uploaded statement file.');
  }

  return { rows: validRows, truncated };
};

/**
 * Parses statement, applies active CategorizationRules via ruleEngine, and flags likely duplicates.
 */
const previewStatementImport = async ({ userId, buffer, originalname, mimetype }) => {
  const { rows: parsedRows, truncated } = await parseStatementBuffer(buffer, originalname, mimetype);

  const rules = await CategorizationRule.find({ user: userId, isActive: true }).lean();

  let minTime = Infinity;
  let maxTime = -Infinity;
  for (const r of parsedRows) {
    const t = r.dateObj.getTime();
    if (t < minTime) minTime = t;
    if (t > maxTime) maxTime = t;
  }

  const windowStart = new Date(minTime - 24 * 60 * 60 * 1000);
  const windowEnd = new Date(maxTime + 24 * 60 * 60 * 1000);

  const existingDocs = await Expenditure.find({
    user: userId,
    deletedAt: null,
    date: { $gte: windowStart, $lte: windowEnd },
  })
    .select('date transactionValue description')
    .lean();

  const existingKeys = new Set(
    existingDocs.map((doc) => {
      const dKey = toUtcDateKey(doc.date);
      const amtKey = Math.round((Number(doc.transactionValue) || 0) * 100);
      const descKey = normalizeDescription(doc.description);
      return `${dKey}|${amtKey}|${descKey}`;
    })
  );

  let duplicateCount = 0;
  let autoCategorizedCount = 0;

  const previewRows = parsedRows.map((row) => {
    const ruleMatch = evaluateRules(
      {
        description: row.description,
        paymentMethod: row.paymentMethod,
        merchant: row.description,
      },
      rules
    );

    const category = ruleMatch?.category || row.csvCategory || 'Other';
    const matchedRuleName = ruleMatch?.matchedRule?.name || null;
    if (ruleMatch) {
      autoCategorizedCount += 1;
    }

    const dedupeKey = `${row.date}|${Math.round(row.transactionValue * 100)}|${normalizeDescription(
      row.description
    )}`;
    const isDuplicate = existingKeys.has(dedupeKey);
    if (isDuplicate) {
      duplicateCount += 1;
    }

    return {
      rowIndex: row.rowIndex,
      date: row.date,
      description: row.description,
      transactionValue: row.transactionValue,
      transactionType: row.transactionType,
      paymentMethod: row.paymentMethod,
      category,
      matchedRuleName,
      isDuplicate,
    };
  });

  logger.info(
    {
      module: 'statementImportService',
      action: 'preview',
      validCount: previewRows.length,
      duplicateCount,
      autoCategorizedCount,
      truncated,
    },
    'Generated statement import preview'
  );

  return {
    rows: previewRows,
    summary: {
      totalParsed: previewRows.length,
      validCount: previewRows.length,
      duplicateCount,
      autoCategorizedCount,
      truncated,
    },
  };
};

/**
 * Atomically commits validated statement rows inside a single ACID transaction with
 * strictly disjoint starting-balance (< earliestDate) and chronological merge (>= earliestDate).
 */
const commitStatementImport = async ({ userId, rows, canModify, onBeforeCommit }) => {
  assertNotMaintenanceReadOnly('statementImportService.commitStatementImport');
  if (!canModify) {
    throw new ForbiddenError('View-only access: modifications are not permitted');
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new BadRequestError('At least one row is required to commit');
  }
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new BadRequestError(`Cannot import more than ${MAX_IMPORT_ROWS} rows in a single commit`);
  }

  const preparedIncoming = rows.map((row, idx) => {
    const dateObj = parseToMiddayUtc(row.date);
    if (!dateObj) {
      throw new BadRequestError(`Invalid date on row ${idx + 1}`);
    }
    return {
      isExisting: false,
      sortIdx: idx,
      date: dateObj,
      description: String(row.description).trim().slice(0, 500),
      transactionValue: Math.round(Number(row.transactionValue) * 100) / 100,
      transactionType: row.transactionType || 'W',
      paymentMethod: row.paymentMethod || 'Bank',
      category: String(row.category || 'Other').trim().slice(0, 100) || 'Other',
    };
  });

  preparedIncoming.sort((a, b) => a.date.getTime() - b.date.getTime() || a.sortIdx - b.sortIdx);
  const earliestDate = preparedIncoming[0].date;

  return executeInTransaction(async (session) => {
    await acquireUserLedgerLock(userId, session);

    // Step 1: Strictly disjoint starting balance strictly BEFORE earliestDate
    const priorDoc = await Expenditure.findOne({
      user: userId,
      deletedAt: null,
      date: { $lt: earliestDate },
    })
      .sort({ date: -1, _id: -1 })
      .session(session)
      .lean();

    let bankPiastres = resolveLiquidBalanceInPiastres(priorDoc, 'bank');
    let cashPiastres = resolveLiquidBalanceInPiastres(priorDoc, 'cash');
    let prepaidPiastres = resolveLiquidBalanceInPiastres(priorDoc, 'prepaid');

    // Step 2: Disjoint merge set strictly AT OR AFTER earliestDate
    const existingFromBoundary = await Expenditure.find({
      user: userId,
      deletedAt: null,
      date: { $gte: earliestDate },
    })
      .sort({ date: 1, _id: 1 })
      .session(session)
      .lean();

    const timeline = [
      ...existingFromBoundary.map((doc) => ({
        isExisting: true,
        doc,
        date: new Date(doc.date),
      })),
      ...preparedIncoming,
    ];

    // Deterministic chronological order: date asc, existing before incoming on equal timestamp
    timeline.sort((a, b) => {
      const diff = a.date.getTime() - b.date.getTime();
      if (diff !== 0) return diff;
      if (a.isExisting !== b.isExisting) return a.isExisting ? -1 : 1;
      if (a.isExisting && b.isExisting) {
        return String(a.doc._id).localeCompare(String(b.doc._id));
      }
      return a.sortIdx - b.sortIdx;
    });

    const newDocs = [];
    const shiftOps = [];
    const incomingDeltas = [];

    const applyDeltas = (deltas) => {
      for (const entry of deltas) {
        if (entry.account === 'bank') bankPiastres += entry.deltaInPiastres;
        else if (entry.account === 'cash') cashPiastres += entry.deltaInPiastres;
        else if (entry.account === 'prepaid') prepaidPiastres += entry.deltaInPiastres;
      }
    };

    for (const item of timeline) {
      if (item.isExisting) {
        const d = item.doc;
        const deltas = calculateSignedDeltas({
          transactionType: d.transactionType,
          transactionValue: Number(d.transactionValue) || 0,
          paymentMethod: d.paymentMethod,
          fromAccount: d.fromAccount,
          toAccount: d.toAccount,
          logBankOp: d.logBankOp,
          logCashOp: d.logCashOp,
          logPrepaidOp: d.logPrepaidOp,
        });

        applyDeltas(deltas);

        const nextBank = fromPiastres(bankPiastres);
        const nextCash = fromPiastres(cashPiastres);
        const nextPrepaid = fromPiastres(prepaidPiastres);

        shiftOps.push({
          updateOne: {
            filter: { _id: d._id, user: userId },
            update: {
              $set: {
                bank: nextBank,
                bankInPiastres: bankPiastres,
                cash: nextCash,
                cashInPiastres: cashPiastres,
                prepaid: nextPrepaid,
                prepaidInPiastres: prepaidPiastres,
                runningBalances: {
                  bank: nextBank,
                  cash: nextCash,
                  prepaid: nextPrepaid,
                },
                runningBalancesInPiastres: {
                  bank: bankPiastres,
                  cash: cashPiastres,
                  prepaid: prepaidPiastres,
                },
              },
            },
          },
        });
      } else {
        const deltas = calculateSignedDeltas({
          transactionType: item.transactionType,
          transactionValue: item.transactionValue,
          paymentMethod: item.paymentMethod,
        });

        applyDeltas(deltas);
        incomingDeltas.push(...deltas);

        const nextBank = fromPiastres(bankPiastres);
        const nextCash = fromPiastres(cashPiastres);
        const nextPrepaid = fromPiastres(prepaidPiastres);

        newDocs.push({
          user: userId,
          date: item.date,
          bank: nextBank,
          bankInPiastres: bankPiastres,
          cash: nextCash,
          cashInPiastres: cashPiastres,
          prepaid: nextPrepaid,
          prepaidInPiastres: prepaidPiastres,
          runningBalances: {
            bank: nextBank,
            cash: nextCash,
            prepaid: nextPrepaid,
          },
          runningBalancesInPiastres: {
            bank: bankPiastres,
            cash: cashPiastres,
            prepaid: prepaidPiastres,
          },
          transactionValue: item.transactionValue,
          transactionValueInPiastres: toPiastres(item.transactionValue),
          currency: 'EGP',
          foreignAmount: null,
          exchangeRateSnapshot: 1,
          transactionType: item.transactionType,
          paymentMethod: item.paymentMethod,
          categories: [item.category],
          description: item.description,
          deletedAt: null,
        });
      }
    }

    await applyAccountDeltas({
      userId,
      deltas: incomingDeltas,
      session,
    });

    await Expenditure.insertMany(newDocs, { session });
    if (shiftOps.length > 0) {
      await Expenditure.bulkWrite(shiftOps, { session });
    }

    const payload = {
      importedCount: newDocs.length,
      earliestDate: toUtcDateKey(earliestDate),
      latestBalances: {
        bank: fromPiastres(bankPiastres),
        cash: fromPiastres(cashPiastres),
        prepaid: fromPiastres(prepaidPiastres),
      },
    };

    if (onBeforeCommit) {
      await onBeforeCommit(session, payload);
    }

    logger.info(
      {
        module: 'statementImportService',
        action: 'commit',
        importedCount: newDocs.length,
        shiftedCount: shiftOps.length,
      },
      'Committed statement import atomically'
    );

    return payload;
  });
};

module.exports = {
  MAX_IMPORT_ROWS,
  parseStatementBuffer,
  previewStatementImport,
  commitStatementImport,
};
