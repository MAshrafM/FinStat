// backend/tests/integration/currencyApi.test.js
const request = require('supertest');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = require('../../server');
const testDbReplSet = require('../helpers/testDbReplSet');
const User = require('../../models/User');
const Currency = require('../../models/Currency');
const ForexRateHistory = require('../../models/ForexRateHistory');
const Expenditure = require('../../models/Expenditure');
const marketPriceService = require('../../utils/marketPriceService');

jest.setTimeout(60000);

describe('Currency API Integration Tests (Phase 7)', () => {
  let testManager;
  let managerToken;
  let testViewer;
  let viewerToken;
  let currencyRatesSpy;

  beforeAll(async () => {
    await testDbReplSet.connect();

    currencyRatesSpy = jest.spyOn(marketPriceService, 'getCurrencyRates').mockResolvedValue({
      data: [
        { currencyID: 'USD', buyRate: 48.5, sellRate: 48.75 },
        { currencyID: 'EUR', buyRate: 52.1, sellRate: 52.4 },
        { currencyID: 'SAR', buyRate: 12.9, sellRate: 13.0 },
      ],
      isStale: false,
      timestamp: Date.now(),
    });

    const mUsername = 'curr_test_manager';
    const vUsername = 'curr_test_viewer';
    await User.deleteMany({ username: { $in: [mUsername, vUsername] } });

    const hashedPassword = await bcrypt.hash('Password123!', 10);
    testManager = await User.create({
      username: mUsername,
      email: 'curr_mgr@finstat.io',
      password: hashedPassword,
      role: 'manager',
    });

    testViewer = await User.create({
      username: vUsername,
      email: 'curr_viewer@finstat.io',
      password: hashedPassword,
      role: 'viewer',
      managedBy: testManager._id,
    });

    const jwtSecret = process.env.JWT_SECRET || 'secret';
    managerToken = jwt.sign(
      { user: { id: testManager._id.toString(), role: testManager.role } },
      jwtSecret,
      { expiresIn: '1h' }
    );

    viewerToken = jwt.sign(
      { user: { id: testViewer._id.toString(), role: testViewer.role } },
      jwtSecret,
      { expiresIn: '1h' }
    );
  });

  afterAll(async () => {
    if (currencyRatesSpy) currencyRatesSpy.mockRestore();
    if (testManager) {
      await Currency.deleteMany({ user: testManager._id });
      await Expenditure.deleteMany({ user: testManager._id });
      await User.deleteMany({ _id: { $in: [testManager._id, testViewer._id] } });
    }
    await testDbReplSet.closeDatabase();
  });

  let createdCurrencyId;

  test('POST /api/currency creates currency holding with normalized code and valuation', async () => {
    const res = await request(app)
      .post('/api/currency')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        name: 'Dollar',
        amount: 2000,
        price: 94000, // 47.0 EGP/USD
        date: '2026-02-01T00:00:00.000Z',
      });

    expect(res.status).toBe(201);
    expect(res.body.currencyCode).toBe('USD');
    expect(res.body.purchaseRate).toBe(47);
    expect(res.body.priceInPiastres).toBe(9400000);
    expect(res.body.currentRate).toBeGreaterThan(0);
    expect(typeof res.body.unrealizedGainLoss).toBe('number');
    expect(res.body.rateSource).toBeDefined();
    expect(typeof res.body.isStale).toBe('boolean');
    createdCurrencyId = res.body._id;
  });

  test('GET /api/currency returns list with health status and unrealized P&L', async () => {
    const res = await request(app)
      .get('/api/currency')
      .set('Authorization', `Bearer ${managerToken}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);

    const item = res.body.find((c) => c._id === createdCurrencyId);
    expect(item).toBeDefined();
    expect(item.currencyCode).toBe('USD');
    expect(item.currentValue).toBeGreaterThan(0);
    expect(typeof item.gainLossPercentage).toBe('number');
  });

  test('POST /api/currency/revalue revalues holdings and records daily snapshot', async () => {
    const res = await request(app)
      .post('/api/currency/revalue')
      .set('Authorization', `Bearer ${managerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.updated).toBeGreaterThan(0);
    expect(res.body.rates).toBeDefined();
    expect(Array.isArray(res.body.holdings)).toBe(true);

    // Verify snapshot in database
    const snapshot = await ForexRateHistory.findOne().sort({ date: -1 });
    expect(snapshot).toBeDefined();
    expect(snapshot.baseCurrency).toBe('EGP');
  });

  test('GET /api/currency/rate-history retrieves daily snapshots', async () => {
    const res = await request(app)
      .get('/api/currency/rate-history?limit=10&currencyCode=USD')
      .set('Authorization', `Bearer ${managerToken}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body[0].date).toBeDefined();
    expect(res.body[0].rate).toBeDefined();
  });

  test('Viewer is rejected from triggering revaluation (403 Forbidden)', async () => {
    const res = await request(app)
      .post('/api/currency/revalue')
      .set('Authorization', `Bearer ${viewerToken}`);

    expect(res.status).toBe(403);
  });
  test('POST /api/currency creates currency holding and generates linked outflow bridge expenditure with transactionType S', async () => {
    const res = await request(app)
      .post('/api/currency')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        name: 'Dollar',
        amount: 500,
        price: 25000,
        date: '2026-06-01T00:00:00.000Z',
        sourceAccount: 'Bank',
      });

    expect(res.status).toBe(201);
    expect(res.body._id).toBeDefined();

    const currencyDoc = await Currency.findById(res.body._id);
    expect(currencyDoc.linkedExpenditureId).toBeDefined();

    const exp = await Expenditure.findById(currencyDoc.linkedExpenditureId);
    expect(exp).toBeDefined();
    expect(exp.transactionType).toBe('S');
    expect(exp.categories).toEqual(['Investment']);
    expect(exp.bridgeDirection).toBe('outflow');
    expect(exp.autoGenerated).toBe(true);
    expect(exp.paymentMethod).toBe('Bank');
    expect(exp.transactionValue).toBe(25000);
    expect(exp.linkedCurrencyId.toString()).toBe(res.body._id.toString());
  });

  test('DELETE /api/currency/:id soft-deletes currency and cascades reversal to linked expenditure', async () => {
    const createRes = await request(app)
      .post('/api/currency')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        name: 'Euro',
        amount: 100,
        price: 5500,
        date: '2026-06-02T00:00:00.000Z',
      });

    const currId = createRes.body._id;
    const currencyDoc = await Currency.findById(currId);
    const expenditureId = currencyDoc.linkedExpenditureId;

    const delRes = await request(app)
      .delete(`/api/currency/${currId}`)
      .set('Authorization', `Bearer ${managerToken}`);

    expect(delRes.status).toBe(200);

    const exp = await Expenditure.findById(expenditureId);
    expect(exp.deletedAt).not.toBeNull();
  });
});
