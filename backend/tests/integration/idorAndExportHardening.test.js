// backend/tests/integration/idorAndExportHardening.test.js
const request = require('supertest');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const app = require('../../server');
const testDbReplSet = require('../helpers/testDbReplSet');
const User = require('../../models/User');
const Paycheck = require('../../models/Paycheck');
const Expenditure = require('../../models/Expenditure');
const Budget = require('../../models/Budget');
const CategorizationRule = require('../../models/CategorizationRule');
const CorporateAction = require('../../models/CorporateAction');
const Currency = require('../../models/Currency');
const MutualFundTrade = require('../../models/MutualFundTrade');
const RecurringSuggestion = require('../../models/RecurringSuggestion');
const Category = require('../../models/Category');
const { generateAccessToken } = require('../../utils/tokenUtils');

jest.setTimeout(30000);

describe('Phase A2-1b IDOR Normalization, Export & Input Hardening Integration Suite', () => {
  let ownerUser;
  let viewerUser;
  let attackerUser;
  let ownerToken;
  let viewerToken;
  let attackerToken;

  let ownerPaycheck;
  let ownerExpenditure;
  let ownerBudget;
  let ownerRule;
  let ownerCorpAction;
  let ownerCurrency;
  let ownerMfTrade;
  let ownerSuggestion;

  beforeAll(async () => {
    await testDbReplSet.connect();

    await User.deleteMany({
      username: { $in: ['a21b_owner', 'a21b_viewer', 'a21b_attacker'] },
    });

    const hashedPassword = await bcrypt.hash('Password123!', 10);
    ownerUser = await User.create({
      username: 'a21b_owner',
      password: hashedPassword,
      role: 'manager',
    });
    viewerUser = await User.create({
      username: 'a21b_viewer',
      password: hashedPassword,
      role: 'viewer',
      managedBy: ownerUser._id,
    });
    attackerUser = await User.create({
      username: 'a21b_attacker',
      password: hashedPassword,
      role: 'manager',
    });

    ownerToken = generateAccessToken(ownerUser);
    viewerToken = generateAccessToken(viewerUser);
    attackerToken = generateAccessToken(attackerUser);

    ownerPaycheck = await Paycheck.create({
      user: ownerUser._id,
      period: '2026-01',
      payDate: new Date('2026-01-25T12:00:00.000Z'),
      grossSalary: 20000,
      netPay: 17000,
    });

    ownerExpenditure = await Expenditure.create({
      user: ownerUser._id,
      date: new Date('2026-01-15T12:00:00.000Z'),
      category: 'Food',
      transactionValue: 250,
      transactionType: 'W',
      paymentMethod: 'Cash',
      description: '=1+1',
      cash: 250,
    });

    // Soft-deleted expenditure that must NOT appear in exports
    await Expenditure.create({
      user: ownerUser._id,
      date: new Date('2026-01-16T12:00:00.000Z'),
      category: 'Food',
      transactionValue: 999,
      transactionType: 'W',
      paymentMethod: 'Cash',
      description: 'DELETED_RECORD',
      deletedAt: new Date(),
    });

    ownerBudget = await Budget.create({
      user: ownerUser._id,
      category: 'Food',
      period: 'monthly',
      year: 2026,
      month: 1,
      amount: 5000,
      amountInPiastres: 500000,
    });

    ownerRule = await CategorizationRule.create({
      user: ownerUser._id,
      name: 'Owner Rule',
      field: 'description',
      operator: 'contains',
      value: 'coffee',
      category: 'Food',
    });

    ownerCorpAction = await CorporateAction.create({
      user: ownerUser._id,
      stockCode: 'COMI',
      broker: 'Thndr',
      type: 'split',
      effectiveDate: new Date('2026-01-10T12:00:00.000Z'),
      ratio: 2,
    });

    ownerCurrency = await Currency.create({
      user: ownerUser._id,
      name: 'USD',
      amount: 100,
      price: 5000,
      priceInPiastres: 500000,
      purchaseRate: 50,
      date: new Date('2026-01-12T12:00:00.000Z'),
    });

    ownerMfTrade = await MutualFundTrade.create({
      user: ownerUser._id,
      name: 'CI30',
      code: 'CI30',
      type: 'Buy',
      units: 10,
      price: 100,
      priceInPiastres: 10000,
      totalValue: 1000,
      totalValueInPiastres: 100000,
      date: new Date('2026-01-14T12:00:00.000Z'),
    });

    ownerSuggestion = await RecurringSuggestion.create({
      user: ownerUser._id,
      description: 'Netflix',
      amount: 200,
      frequency: 'monthly',
      category: 'Entertainment',
      confidenceScore: 0.95,
      detectedFrom: new Date('2025-10-01T00:00:00.000Z'),
      detectedTo: new Date('2026-01-01T00:00:00.000Z'),
    });
  });

  afterAll(async () => {
    const userIds = [ownerUser._id, viewerUser._id, attackerUser._id];
    await Promise.all([
      Paycheck.deleteMany({ user: { $in: userIds } }),
      Expenditure.deleteMany({ user: { $in: userIds } }),
      Budget.deleteMany({ user: { $in: userIds } }),
      CategorizationRule.deleteMany({ user: { $in: userIds } }),
      CorporateAction.deleteMany({ user: { $in: userIds } }),
      Currency.deleteMany({ user: { $in: userIds } }),
      MutualFundTrade.deleteMany({ user: { $in: userIds } }),
      RecurringSuggestion.deleteMany({ user: { $in: userIds } }),
      Category.deleteMany({ user: { $in: userIds } }),
      User.deleteMany({ _id: { $in: userIds } }),
    ]);
    await testDbReplSet.closeDatabase();
  });

  describe('1. Cross-Tenant IDOR Normalization (returns 404 across all 9 modules)', () => {
    it('returns 404 (not 403) when another user mutates any owned resource', async () => {
      const checks = [
        request(app).put(`/api/paychecks/${ownerPaycheck._id}`).set('Authorization', attackerToken).send({ grossSalary: 1000 }),
        request(app).delete(`/api/paychecks/${ownerPaycheck._id}`).set('Authorization', attackerToken),
        request(app).put(`/api/expenditures/${ownerExpenditure._id}`).set('Authorization', attackerToken).send({ transactionValue: 10 }),
        request(app).delete(`/api/expenditures/${ownerExpenditure._id}`).set('Authorization', attackerToken),
        request(app).put(`/api/budgets/${ownerBudget._id}`).set('Authorization', attackerToken).send({ amount: 100 }),
        request(app).delete(`/api/budgets/${ownerBudget._id}`).set('Authorization', attackerToken),
        request(app).put(`/api/categorization-rules/${ownerRule._id}`).set('Authorization', attackerToken).send({ value: 'tea' }),
        request(app).delete(`/api/categorization-rules/${ownerRule._id}`).set('Authorization', attackerToken),
        request(app).delete(`/api/corporate-actions/${ownerCorpAction._id}`).set('Authorization', attackerToken),
        request(app).put(`/api/currency/${ownerCurrency._id}`).set('Authorization', attackerToken).send({ amount: 50 }),
        request(app).delete(`/api/currency/${ownerCurrency._id}`).set('Authorization', attackerToken),
        request(app).put(`/api/mutual-funds/${ownerMfTrade._id}`).set('Authorization', attackerToken).send({ units: 5 }),
        request(app).delete(`/api/mutual-funds/${ownerMfTrade._id}`).set('Authorization', attackerToken),
        request(app).post(`/api/recurring-suggestions/${ownerSuggestion._id}/accept`).set('Authorization', attackerToken).send({}),
        request(app).post(`/api/recurring-suggestions/${ownerSuggestion._id}/reject`).set('Authorization', attackerToken),
        request(app).delete(`/api/admin/users/${viewerUser._id}`).set('Authorization', attackerToken),
      ];

      const results = await Promise.all(checks);
      results.forEach((res) => {
        expect(res.statusCode).toBe(404);
      });
    });
  });

  describe('2. Export Hardening (effectiveUserId, deletedAt, CSV Formula Injection, Zod)', () => {
    it('exports manager expenditures for viewer (req.effectiveUserId), excludes soft-deleted, and neutralizes CSV formulas', async () => {
      const res = await request(app)
        .get('/api/export/expenditures?format=csv')
        .set('Authorization', `Bearer ${viewerToken}`);

      expect(res.statusCode).toBe(200);
      expect(res.text).toContain("'=1+1");
      expect(res.text).not.toContain('DELETED_RECORD');
    });

    it('rejects invalid export query parameters with 400', async () => {
      const badDate = await request(app)
        .get('/api/export/expenditures?startDate=2025-02-31')
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(badDate.statusCode).toBe(400);

      const badRange = await request(app)
        .get('/api/export/trades?startDate=2026-12-31&endDate=2026-01-01')
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(badRange.statusCode).toBe(400);
    });
  });

  describe('3. Categories RegExp Escaping & Portfolio Cache RBAC', () => {
    it('creates categories containing regex metacharacters without 500 and prevents case-insensitive duplicates', async () => {
      const createRes = await request(app)
        .post('/api/categories')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: 'C++ (Work) [2026]' });

      expect(createRes.statusCode).toBe(201);

      const dupRes = await request(app)
        .post('/api/categories')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: 'c++ (work) [2026]' });

      expect(dupRes.statusCode).toBe(409);
    });

    it('blocks viewer from POST /api/portfolio/clear-cache (403) and allows manager (200)', async () => {
      const viewerRes = await request(app)
        .post('/api/portfolio/clear-cache')
        .set('Authorization', `Bearer ${viewerToken}`);
      expect(viewerRes.statusCode).toBe(403);

      const ownerRes = await request(app)
        .post('/api/portfolio/clear-cache')
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(ownerRes.statusCode).toBe(200);
    });
  });
});
