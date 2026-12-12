// backend/tests/integration/expenditureSearchAndImport.test.js
const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const ExcelJS = require('exceljs');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');
const Expenditure = require('../../models/Expenditure');
const CategorizationRule = require('../../models/CategorizationRule');
const User = require('../../models/User');
const errorHandler = require('../../middleware/errorHandler');

let mockActiveUserId = null;
let mockActiveCanModify = true;

jest.mock('../../middleware/auth', () => (req, res, next) => {
  req.user = { id: mockActiveUserId.toString(), role: mockActiveCanModify ? 'manager' : 'viewer' };
  req.effectiveUserId = mockActiveUserId.toString();
  req.canModify = mockActiveCanModify;
  next();
});

const expendituresRouter = require('../../routes/expenditures');

const buildApp = () => {
  const app = express();
  app.use(express.json());
  app.use('/api/expenditures', expendituresRouter);
  app.use(errorHandler);
  return app;
};

describe('Phase A2-8b-1 (FEAT2-005): Multi-Facet Expenditure Search & CSV/XLSX Import (Real RS)', () => {
  let app;
  let userA;
  let userB;

  beforeAll(async () => {
    await connect();
    app = buildApp();
  }, 60000);

  afterAll(async () => {
    await closeDatabase();
  }, 30000);

  beforeEach(async () => {
    await clearDatabase();
    userA = await User.create({
      username: 'import_user_a',
      email: 'import_a@finstat.test',
      password: 'Password123!',
      role: 'manager',
    });
    userB = await User.create({
      username: 'import_user_b',
      email: 'import_b@finstat.test',
      password: 'Password123!',
      role: 'manager',
    });
    mockActiveUserId = userA._id;
    mockActiveCanModify = true;
  });

  describe('T1: Multi-Facet Expenditure Search & Bounds Validation', () => {
    test('filters by search (escaping regex metacharacters), category, paymentMethod, date range, amount range, and enforces tenant isolation & 400 on invalid bounds', async () => {
      await Expenditure.create([
        {
          user: userA._id,
          date: new Date('2026-01-10T12:00:00Z'),
          bank: 9000,
          cash: 0,
          prepaid: 0,
          transactionValue: 250,
          transactionType: 'W',
          paymentMethod: 'Bank',
          categories: ['Groceries'],
          description: 'Carrefour (Maadi) Market',
        },
        {
          user: userA._id,
          date: new Date('2026-01-20T12:00:00Z'),
          bank: 8000,
          cash: 0,
          prepaid: 0,
          transactionValue: 1000,
          transactionType: 'W',
          paymentMethod: 'Cash',
          categories: ['Dining'],
          description: 'Dinner Downtown',
        },
        {
          user: userB._id,
          date: new Date('2026-01-10T12:00:00Z'),
          bank: 5000,
          cash: 0,
          prepaid: 0,
          transactionValue: 250,
          transactionType: 'W',
          paymentMethod: 'Bank',
          categories: ['Groceries'],
          description: 'Carrefour (Maadi) Market',
        },
      ]);

      const res = await request(app)
        .get('/api/expenditures')
        .query({
          search: '(Maadi)',
          category: 'Groceries',
          paymentMethod: 'Bank',
          startDate: '2026-01-01',
          endDate: '2026-01-15',
          minAmount: '100',
          maxAmount: '500',
        });

      expect(res.status).toBe(200);
      expect(res.body.total).toBe(1);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].description).toBe('Carrefour (Maadi) Market');
      expect(res.body.data[0].user.toString()).toBe(userA._id.toString());

      // Invalid bounds -> 400
      const badAmount = await request(app)
        .get('/api/expenditures')
        .query({ minAmount: '500', maxAmount: '100' });
      expect(badAmount.status).toBe(400);

      const badDates = await request(app)
        .get('/api/expenditures')
        .query({ startDate: '2026-02-01', endDate: '2026-01-01' });
      expect(badDates.status).toBe(400);
    });
  });

  describe('T2: CSV & XLSX Preview, ruleEngine Auto-Categorization, Deduplication, 400/413 & Viewer 403', () => {
    test('parses CSV & XLSX statements, applies CategorizationRule, flags duplicates, rejects .txt (400), >5MB (413), and viewers (403)', async () => {
      await CategorizationRule.create({
        user: userA._id,
        name: 'Uber Transport Rule',
        field: 'description',
        operator: 'contains',
        value: 'uber',
        category: 'Transport',
        priority: 10,
        isActive: true,
      });

      await Expenditure.create({
        user: userA._id,
        date: new Date('2026-02-05T12:00:00Z'),
        bank: 9850,
        cash: 0,
        prepaid: 0,
        transactionValue: 150,
        transactionType: 'W',
        paymentMethod: 'Bank',
        categories: ['Transport'],
        description: 'Uber Cairo Trip',
      });

      const csvContent = [
        'Date,Description,Debit,Credit,Payment Method',
        '2026-02-05,Uber Cairo Trip,150,,Bank',
        '2026-02-06,Salary Bonus,,5000,Bank',
      ].join('\n');

      const csvRes = await request(app)
        .post('/api/expenditures/import/preview')
        .attach('file', Buffer.from(csvContent, 'utf8'), { filename: 'statement.csv', contentType: 'text/csv' });

      expect(csvRes.status).toBe(200);
      expect(csvRes.body.summary.validCount).toBe(2);
      expect(csvRes.body.summary.duplicateCount).toBe(1);
      expect(csvRes.body.summary.autoCategorizedCount).toBe(1);
      expect(csvRes.body.rows[0]).toMatchObject({
        date: '2026-02-05',
        transactionValue: 150,
        transactionType: 'W',
        category: 'Transport',
        matchedRuleName: 'Uber Transport Rule',
        isDuplicate: true,
      });
      expect(csvRes.body.rows[1]).toMatchObject({
        date: '2026-02-06',
        transactionValue: 5000,
        transactionType: 'T',
        isDuplicate: false,
      });

      // XLSX buffer preview
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Statement');
      ws.addRow(['Transaction Date', 'Merchant', 'Amount']);
      ws.addRow(['10/02/2026', 'Uber Airport', 220]);
      const xlsxBuf = await wb.xlsx.writeBuffer();

      const xlsxRes = await request(app)
        .post('/api/expenditures/import/preview')
        .attach('file', Buffer.from(xlsxBuf), {
          filename: 'statement.xlsx',
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        });

      expect(xlsxRes.status).toBe(200);
      expect(xlsxRes.body.rows).toHaveLength(1);
      expect(xlsxRes.body.rows[0]).toMatchObject({
        date: '2026-02-10',
        transactionValue: 220,
        category: 'Transport',
        isDuplicate: false,
      });

      // Unsupported .txt -> 400
      const badExtRes = await request(app)
        .post('/api/expenditures/import/preview')
        .attach('file', Buffer.from('hello world'), { filename: 'notes.txt', contentType: 'application/octet-stream' });
      expect(badExtRes.status).toBe(400);

      // Oversized > 5 MB -> 413
      const bigBuf = Buffer.alloc(5 * 1024 * 1024 + 1024, 'a');
      const bigRes = await request(app)
        .post('/api/expenditures/import/preview')
        .attach('file', bigBuf, { filename: 'huge.csv', contentType: 'text/csv' });
      expect(bigRes.status).toBe(413);

      // Viewer blocked pre-upload -> 403
      mockActiveCanModify = false;
      const viewerRes = await request(app)
        .post('/api/expenditures/import/preview')
        .attach('file', Buffer.from(csvContent, 'utf8'), { filename: 'statement.csv', contentType: 'text/csv' });
      expect(viewerRes.status).toBe(403);
    });
  });

  describe('T3: ACID Commit, Disjoint Same-Day Boundary, Piastre Parity, Viewer 403 & 200-Row Cap', () => {
    test('commits backdated + same-day rows without double-counting existing same-day row, updates *InPiastres, blocks viewers (403) & >200 rows (400)', async () => {
      // Seed 3 chronological existing rows:
      // 1) Jan 01: +10,000 Bank (running Bank = 10,000)
      // 2) Jan 10 (SAME DAY as earliest import): -500 Bank (running Bank = 9,500)
      // 3) Jan 20 (AFTER import): -1,000 Bank (running Bank = 8,500)
      const jan01 = await Expenditure.create({
        user: userA._id,
        date: new Date('2026-01-01T12:00:00Z'),
        bank: 10000,
        bankInPiastres: 1000000,
        cash: 0,
        prepaid: 0,
        runningBalances: { bank: 10000, cash: 0, prepaid: 0 },
        transactionValue: 10000,
        transactionValueInPiastres: 1000000,
        transactionType: 'T',
        paymentMethod: 'Bank',
        categories: ['Salary'],
        description: 'Opening Balance',
      });
      const jan10 = await Expenditure.create({
        user: userA._id,
        date: new Date('2026-01-10T12:00:00Z'),
        bank: 9500,
        bankInPiastres: 950000,
        cash: 0,
        prepaid: 0,
        runningBalances: { bank: 9500, cash: 0, prepaid: 0 },
        transactionValue: 500,
        transactionValueInPiastres: 50000,
        transactionType: 'W',
        paymentMethod: 'Bank',
        categories: ['Groceries'],
        description: 'Existing Same-Day Expense',
      });
      const jan20 = await Expenditure.create({
        user: userA._id,
        date: new Date('2026-01-20T12:00:00Z'),
        bank: 8500,
        bankInPiastres: 850000,
        cash: 0,
        prepaid: 0,
        runningBalances: { bank: 8500, cash: 0, prepaid: 0 },
        transactionValue: 1000,
        transactionValueInPiastres: 100000,
        transactionType: 'W',
        paymentMethod: 'Bank',
        categories: ['Utilities'],
        description: 'Later Expense',
      });

      // Commit 2 rows: one on Jan 10 (-200 Bank) and one on Jan 15 (+300 Bank)
      // Expected chronological timeline:
      // Jan 01: 10,000 (untouched, strictly < earliestDate)
      // Jan 10 existing (-500): 9,500 (counted ONCE, not twice!)
      // Jan 10 imported (-200): 9,300
      // Jan 15 imported (+300): 9,600
      // Jan 20 existing (-1,000): 8,600
      const commitRes = await request(app)
        .post('/api/expenditures/import/commit')
        .set('Idempotency-Key', `imp-${new mongoose.Types.ObjectId().toString()}`)
        .send({
          rows: [
            {
              date: '2026-01-15',
              description: 'Cashback Credit',
              transactionValue: 300,
              transactionType: 'T',
              paymentMethod: 'Bank',
              category: 'Other',
            },
            {
              date: '2026-01-10',
              description: 'Same-Day Imported Coffee',
              transactionValue: 200,
              transactionType: 'W',
              paymentMethod: 'Bank',
              category: 'Dining',
            },
          ],
        });

      expect(commitRes.status).toBe(201);
      expect(commitRes.body.importedCount).toBe(2);
      expect(commitRes.body.latestBalances.bank).toBe(8600);

      const refreshedJan01 = await Expenditure.findById(jan01._id).lean();
      const refreshedJan10 = await Expenditure.findById(jan10._id).lean();
      const refreshedJan20 = await Expenditure.findById(jan20._id).lean();
      const importedSameDay = await Expenditure.findOne({
        user: userA._id,
        description: 'Same-Day Imported Coffee',
      }).lean();

      expect(refreshedJan01.bank).toBe(10000);
      expect(refreshedJan10.bank).toBe(9500);
      expect(refreshedJan10.bankInPiastres).toBe(950000);
      expect(importedSameDay.bank).toBe(9300);
      expect(importedSameDay.bankInPiastres).toBe(930000);
      expect(importedSameDay.transactionValueInPiastres).toBe(20000);
      expect(refreshedJan20.bank).toBe(8600);
      expect(refreshedJan20.bankInPiastres).toBe(860000);
      expect(refreshedJan20.runningBalances.bank).toBe(8600);

      // > 200 rows -> 400
      const oversizedRows = Array.from({ length: 201 }, (_, idx) => ({
        date: '2026-02-01',
        description: `Row ${idx}`,
        transactionValue: 10,
        transactionType: 'W',
        paymentMethod: 'Bank',
        category: 'Other',
      }));
      const capRes = await request(app)
        .post('/api/expenditures/import/commit')
        .send({ rows: oversizedRows });
      expect(capRes.status).toBe(400);

      // Viewer blocked -> 403
      mockActiveCanModify = false;
      const viewerCommit = await request(app)
        .post('/api/expenditures/import/commit')
        .send({
          rows: [
            {
              date: '2026-02-01',
              description: 'Viewer Attempt',
              transactionValue: 50,
              transactionType: 'W',
              paymentMethod: 'Bank',
              category: 'Other',
            },
          ],
        });
      expect(viewerCommit.status).toBe(403);
    });
  });
});
