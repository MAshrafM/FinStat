// backend/tests/integration/rightsIssuesApi.test.js
const request = require('supertest');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');
const { generateAccessToken } = require('../../utils/tokenUtils');
const app = require('../../server');
const User = require('../../models/User');
const Trade = require('../../models/Trade');
const portfolioService = require('../../utils/portfolioService');
const { validateAvailableShares } = require('../../utils/tradeValidator');
const { buildEjsonBackup } = require('../../utils/backupExporter');
const { importBackupBuffer } = require('../../utils/backupImporter');

jest.setTimeout(120000);

describe('Phase 5a (W5a U4): /api/corporate-actions/rights/* Real-RS Integration Suite (T10b-API)', () => {
  let owner;
  let viewer;
  let otherUser;
  let ownerToken;
  let viewerToken;
  let otherToken;

  beforeAll(async () => {
    await connect();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    portfolioService.invalidatePortfolioCache();

    owner = await User.create({ username: 'w5a_owner', password: 'Password123!', role: 'manager' });
    viewer = await User.create({
      username: 'w5a_viewer',
      password: 'Password123!',
      role: 'viewer',
      managedBy: owner._id,
    });
    otherUser = await User.create({ username: 'w5a_other', password: 'Password123!', role: 'manager' });

    ownerToken = generateAccessToken(owner);
    viewerToken = generateAccessToken(viewer);
    otherToken = generateAccessToken(otherUser);
  });

  test('T10b-API-1: Full 4-scenario EGX rights lifecycle (Grant -> Buy -> Exercise -> Oversell check -> Sell Return of Capital -> Expire), broker cash, and EJSON backup round-trip', async () => {
    // Seed broker cash TopUp (50,000 EGP) + initial Buy 100 COMI @ 50 EGP = 5,000 EGP
    await Trade.create([
      {
        user: owner._id,
        date: new Date('2026-01-01T00:00:00Z'),
        broker: 'Thndr',
        type: 'TopUp',
        totalValue: 50000,
        totalValueInPiastres: 5000000,
      },
      {
        user: owner._id,
        date: new Date('2026-01-05T00:00:00Z'),
        broker: 'Thndr',
        stockCode: 'COMI',
        type: 'Buy',
        shares: 100,
        price: 50,
        priceInPiastres: 5000,
        totalValue: 5000,
        totalValueInPiastres: 500000,
      },
    ]);

    // 1. Grant 100 COMI_R1 rights
    const grantRes = await request(app)
      .post('/api/corporate-actions/rights/grant')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        date: '2026-02-01',
        broker: 'Thndr',
        underlyingStockCode: 'COMI',
        rightsTicker: 'COMI_R1',
        rightsUnits: 100,
        subscriptionPrice: 10,
      });
    expect(grantRes.status).toBe(201);

    // 2. Buy 50 more tradable COMI_R1 @ 4 EGP + 10 fees = 210 EGP
    const buyRes = await request(app)
      .post('/api/corporate-actions/rights/buy')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        date: '2026-02-02',
        broker: 'Thndr',
        underlyingStockCode: 'COMI',
        rightsTicker: 'COMI_R1',
        rightsUnits: 50,
        price: 4,
        fees: 10,
      });
    expect(buyRes.status).toBe(201);

    // 3. Over-exercise guard (> 150 available -> 400)
    const overRes = await request(app)
      .post('/api/corporate-actions/rights/exercise')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        date: '2026-02-05',
        broker: 'Thndr',
        underlyingStockCode: 'COMI',
        rightsTicker: 'COMI_R1',
        rightsUnits: 200,
        newShares: 200,
        subscriptionPrice: 10,
      });
    expect(overRes.status).toBe(400);

    // 4. Exercise 60 rights (consumes 60 granted rights) into 60 COMI shares @ 10 EGP + 15 fees = 615 EGP
    const exRes = await request(app)
      .post('/api/corporate-actions/rights/exercise')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        date: '2026-02-05',
        broker: 'Thndr',
        underlyingStockCode: 'COMI',
        rightsTicker: 'COMI_R1',
        rightsUnits: 60,
        newShares: 60,
        subscriptionPrice: 10,
        fees: 15,
      });
    expect(exRes.status).toBe(201);

    // Verify stockOversellDefense recognizes 100 bought + 60 exercised = 160 available shares!
    const availCheck = await validateAvailableShares(owner._id, 'Thndr', 'COMI', 160);
    expect(availCheck.valid).toBe(true);
    expect(availCheck.availableShares).toBe(160);

    // 5. Sell 40 remaining granted rights @ 5 EGP - 5 fees = 195 EGP (Return of Capital -> reduces COMI cost basis!)
    const sellRes = await request(app)
      .post('/api/corporate-actions/rights/sell')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        date: '2026-02-08',
        broker: 'Thndr',
        underlyingStockCode: 'COMI',
        rightsTicker: 'COMI_R1',
        rightsUnits: 40,
        price: 5,
        fees: 5,
        rightsSource: 'granted',
      });
    expect(sellRes.status).toBe(201);

    // 6. Expire remaining 50 purchased rights worthless -> -210 EGP realized loss
    const expRes = await request(app)
      .post('/api/corporate-actions/rights/expire')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        date: '2026-02-15',
        broker: 'Thndr',
        underlyingStockCode: 'COMI',
        rightsTicker: 'COMI_R1',
        rightsUnits: 50,
      });
    expect(expRes.status).toBe(201);

    // Verify broker cash: 50000 - 5000 (Buy) - 210 (RightsBuy) - 615 (RightsExercise) + 195 (RightsSell) = 44,370 EGP
    const netBrokerCash = await portfolioService.getNetBrokerCash(owner._id);
    expect(netBrokerCash).toBe(44370);

    // Verify GET /api/corporate-actions/rights/positions
    const posRes = await request(app)
      .get('/api/corporate-actions/rights/positions')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(posRes.status).toBe(200);
    expect(posRes.body.data).toHaveLength(1);
    expect(posRes.body.data[0].underlyingCurrentShares).toBe(160);
    // Underlying cost basis: 5000 + 615 - 195 (Return of Capital) = 5,420 EGP
    expect(posRes.body.data[0].underlyingRemainingCostBasis).toBe(5420);
    expect(posRes.body.data[0].remainingRights).toBe(0);
    expect(posRes.body.data[0].rightsRealizedPL).toBe(-210);

    // Verify EJSON backup export/import round-trip preserves all rights trades
    const buffer = await buildEjsonBackup();
    await clearDatabase();
    await importBackupBuffer(buffer, { allowUsers: true });

    const restoredTrades = await Trade.find({
      user: owner._id,
      type: { $in: ['RightsGrant', 'RightsBuy', 'RightsSell', 'RightsExercise', 'RightsExpire'] },
    }).lean();
    expect(restoredTrades).toHaveLength(5);
  });

  test('T10b-API-2: Enforces Viewer 403 on rights mutations and multi-tenant isolation on positions', async () => {
    const viewerPost = await request(app)
      .post('/api/corporate-actions/rights/grant')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        date: '2026-02-01',
        broker: 'Thndr',
        underlyingStockCode: 'COMI',
        rightsTicker: 'COMI_R1',
        rightsUnits: 100,
      });
    expect(viewerPost.status).toBe(403);

    const viewerGet = await request(app)
      .get('/api/corporate-actions/rights/positions')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(viewerGet.status).toBe(200);

    // Seed owner grant and confirm otherUser sees empty positions
    await request(app)
      .post('/api/corporate-actions/rights/grant')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        date: '2026-02-01',
        broker: 'Thndr',
        underlyingStockCode: 'COMI',
        rightsTicker: 'COMI_R1',
        rightsUnits: 100,
      });

    const otherPos = await request(app)
      .get('/api/corporate-actions/rights/positions')
      .set('Authorization', `Bearer ${otherToken}`);
    expect(otherPos.status).toBe(200);
    expect(otherPos.body.data).toEqual([]);
  });

  test('T10b-API-3: Grant stores ratio & subscriptionFees, positions consolidate Grant+Buy-Sell, and Exercise deducts broker wallet + increases held shares', async () => {
    await Trade.create([
      {
        user: owner._id,
        date: new Date('2026-01-01T00:00:00Z'),
        broker: 'Thndr',
        type: 'TopUp',
        totalValue: 20000,
        totalValueInPiastres: 2000000,
      },
      {
        user: owner._id,
        date: new Date('2026-01-05T00:00:00Z'),
        broker: 'Thndr',
        stockCode: 'COMI',
        type: 'Buy',
        shares: 160,
        price: 50,
        priceInPiastres: 5000,
        totalValue: 8000,
        totalValueInPiastres: 800000,
      },
    ]);

    // Grant with ratio 0.35 -> ceil(160 * 0.35) = 56 rights, subPrice 10, total subscriptionFees 25
    const grantRes = await request(app)
      .post('/api/corporate-actions/rights/grant')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        date: '2026-02-01',
        broker: 'Thndr',
        underlyingStockCode: 'COMI',
        rightsTicker: 'COMI_R1',
        ratio: 0.35,
        rightsUnits: 56,
        subscriptionPrice: 10,
        subscriptionFees: 25,
      });
    expect(grantRes.status).toBe(201);
    expect(grantRes.body.corporateAction.subscriptionFees).toBe(25);

    // Buy 14 more rights, Sell 20 -> remaining = 56 + 14 - 20 = 50
    await request(app)
      .post('/api/corporate-actions/rights/buy')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        date: '2026-02-02',
        broker: 'Thndr',
        underlyingStockCode: 'COMI',
        rightsTicker: 'COMI_R1',
        rightsUnits: 14,
        price: 2,
        fees: 2,
      });
    await request(app)
      .post('/api/corporate-actions/rights/sell')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        date: '2026-02-03',
        broker: 'Thndr',
        underlyingStockCode: 'COMI',
        rightsTicker: 'COMI_R1',
        rightsUnits: 20,
        price: 3,
        fees: 5,
        rightsSource: 'granted',
      });

    const posBefore = await request(app)
      .get('/api/corporate-actions/rights/positions')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(posBefore.status).toBe(200);
    expect(posBefore.body.data[0]).toMatchObject({
      underlyingStockCode: 'COMI',
      broker: 'Thndr',
      grantRatio: 0.35,
      subscriptionPrice: 10,
      subscriptionFees: 25,
      grantedRights: 56,
      purchasedRights: 14,
      soldRights: 20,
      remainingRights: 50,
      underlyingCurrentShares: 160,
    });

    // Exercise remaining 50 rights (omitting newShares -> defaults to 50) @ 10 + 25 fees = 525 EGP
    const cashBefore = await portfolioService.getNetBrokerCash(owner._id);
    const exRes = await request(app)
      .post('/api/corporate-actions/rights/exercise')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        date: '2026-02-10',
        broker: 'Thndr',
        underlyingStockCode: 'COMI',
        rightsTicker: 'COMI_R1',
        rightsUnits: 50,
        subscriptionPrice: 10,
        fees: 25,
      });
    expect(exRes.status).toBe(201);
    expect(exRes.body.shares).toBe(50);
    expect(exRes.body.totalValue).toBe(525);

    const cashAfter = await portfolioService.getNetBrokerCash(owner._id);
    expect(Number((cashBefore - cashAfter).toFixed(2))).toBe(525);

    const posAfter = await request(app)
      .get('/api/corporate-actions/rights/positions')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(posAfter.body.data[0].remainingRights).toBe(0);
    expect(posAfter.body.data[0].underlyingCurrentShares).toBe(210);
  });
});
