// backend/tests/integration/fractionalRealEstate.test.js
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');

const fractionalRouter = require('../../routes/fractionalRealEstate');
const errorHandler = require('../../middleware/errorHandler');
const Expenditure = require('../../models/Expenditure');
const ledgerService = require('../../services/ledgerService');
const { loadAllModels } = require('../../scripts/syncIndexes');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-f1';
jest.setTimeout(30000);

function makeToken(userPayload) {
  return jwt.sign({ user: userPayload }, process.env.JWT_SECRET, { algorithm: 'HS256' });
}

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/fractional-real-estate', fractionalRouter);
  app.use(errorHandler);
  return app;
}

describe('Initiative 03 Phase F1: Fractional Real Estate Core (Real RS)', () => {
  let app;
  let userAId;
  let userBId;
  let tokenA;
  let tokenB;
  let viewerToken;

  beforeAll(async () => {
    await connect();
    app = buildApp();
  }, 60000);

  beforeEach(async () => {
    await clearDatabase();
    userAId = new mongoose.Types.ObjectId();
    userBId = new mongoose.Types.ObjectId();
    const viewerId = new mongoose.Types.ObjectId();

    tokenA = makeToken({ id: userAId.toString(), role: 'manager' });
    tokenB = makeToken({ id: userBId.toString(), role: 'manager' });
    viewerToken = makeToken({
      id: viewerId.toString(),
      role: 'viewer',
      linkedManagerId: userAId.toString(),
    });
  });

  afterAll(async () => {
    await closeDatabase();
  });

  describe('T1: SAFE by Madinet Masr — Valuation, Rentals, Partial Exit, Bridge Guard, IDOR & RBAC (R1, R2, R4)', () => {
    test('handles SAFE full lifecycle with exact integer piastres, rental payout, partial exit, bridge guard 400, IDOR 404, viewer 403, and syncIndexes discovery', async () => {
      expect(loadAllModels().map((m) => m.modelName)).toContain('FractionalProperty');

      // Viewer blocked (403)
      const viewerRes = await request(app)
        .post('/api/fractional-real-estate')
        .set('x-auth-token', viewerToken)
        .send({
          provider: 'SAFE_Madinet_Masr',
          propertyName: 'Blocked SAFE',
          totalShares: 10,
          unitPurchasePrice: 50000,
          purchaseDate: '2026-01-15',
        });
      expect(viewerRes.status).toBe(403);

      // SAFE rejects installment fundingType via Zod superRefine (400)
      const invalidSafeRes = await request(app)
        .post('/api/fractional-real-estate')
        .set('x-auth-token', tokenA)
        .send({
          provider: 'SAFE_Madinet_Masr',
          fundingType: 'installment',
          propertyName: 'Invalid SAFE',
          totalShares: 10,
          unitPurchasePrice: 50000,
          purchaseDate: '2026-01-15',
        });
      expect(invalidSafeRes.status).toBe(400);

      // SAFE off_plan rejects /rentals (400)
      const safeOffPlanRes = await request(app)
        .post('/api/fractional-real-estate')
        .set('x-auth-token', tokenA)
        .send({
          provider: 'SAFE_Madinet_Masr',
          investmentOption: 'off_plan',
          propertyName: 'SAFE Off-Plan Unit',
          totalShares: 5,
          unitPurchasePrice: 40000,
          purchaseDate: '2026-01-15',
        });
      expect(safeOffPlanRes.status).toBe(201);
      expect(safeOffPlanRes.body.data.investmentOption).toBe('off_plan');

      const offPlanRentalRes = await request(app)
        .post(`/api/fractional-real-estate/${safeOffPlanRes.body.data._id}/rentals`)
        .set('x-auth-token', tokenA)
        .send({ date: '2026-04-01', grossAmount: 5000 });
      expect(offPlanRentalRes.status).toBe(400);

      // Nawy rejects fully_funded (400)
      const invalidNawyRes = await request(app)
        .post('/api/fractional-real-estate')
        .set('x-auth-token', tokenA)
        .send({
          provider: 'Nawy_Shares',
          fundingType: 'fully_funded',
          propertyName: 'Invalid Nawy',
          totalShares: 1,
          unitPurchasePrice: 200000,
          purchaseDate: '2026-01-15',
        });
      expect(invalidNawyRes.status).toBe(400);

      // 1. Create SAFE position: 10 shares @ 50,000 EGP (500,000 EGP total) with ledger bridge
      const createRes = await request(app)
        .post('/api/fractional-real-estate')
        .set('x-auth-token', tokenA)
        .set('Idempotency-Key', 'safe-create-1')
        .send({
          provider: 'SAFE_Madinet_Masr',
          propertyName: 'Sarai Commercial SAFE',
          developer: 'Madinet Masr',
          location: 'New Cairo',
          totalShares: 10,
          unitPurchasePrice: 50000,
          currentUnitPrice: 55000,
          purchaseDate: '2026-01-15',
          syncToLedger: true,
          paymentMethod: 'Bank',
        });

      expect(createRes.status).toBe(201);
      const safe = createRes.body.data;
      expect(safe.totalContractPriceInPiastres).toBe(50000000);
      expect(safe.metrics.netWorthEquityInPiastres).toBe(55000000); // 10 * 55,000 EGP
      expect(safe.linkedInitialExpenditureId).toBeTruthy();

      // Bridge direct edit & delete blocked (400)
      await expect(
        ledgerService.updateExpenditure({
          userId: userAId.toString(),
          id: safe.linkedInitialExpenditureId.toString(),
          data: { description: 'Tamper' },
          canModify: true,
        })
      ).rejects.toMatchObject({ statusCode: 400 });

      await expect(
        ledgerService.deleteExpenditure({
          userId: userAId.toString(),
          id: safe.linkedInitialExpenditureId.toString(),
          canModify: true,
        })
      ).rejects.toMatchObject({ statusCode: 400 });

      // 2. Log SAFE rental payout: 10,000 gross - 500 fees - 500 tax = 9,000 net (T inflow)
      const rentalRes = await request(app)
        .post(`/api/fractional-real-estate/${safe._id}/rentals`)
        .set('x-auth-token', tokenA)
        .set('Idempotency-Key', 'safe-rental-1')
        .send({
          date: '2026-04-01',
          grossAmount: 10000,
          fees: 500,
          tax: 500,
          syncToLedger: true,
          paymentMethod: 'Bank',
        });
      expect(rentalRes.status).toBe(201);
      expect(rentalRes.body.data.metrics.cumulativeNetRentInPiastres).toBe(900000);

      // 3. Partial share exit: sell 4 shares for 240,000 EGP with 10,000 EGP fee
      // Net proceeds = 230,000 EGP; proportional cost basis = 4/10 * 500,000 = 200,000 EGP -> P&L = +30,000 EGP
      const exitRes = await request(app)
        .post(`/api/fractional-real-estate/${safe._id}/exits`)
        .set('x-auth-token', tokenA)
        .set('Idempotency-Key', 'safe-exit-1')
        .send({
          exitType: 'share_sale',
          date: '2026-06-01',
          sharesSold: 4,
          salePrice: 240000,
          fees: 10000,
          syncToLedger: true,
          paymentMethod: 'Bank',
        });
      expect(exitRes.status).toBe(201);
      expect(exitRes.body.data.status).toBe('partially_exited');
      expect(exitRes.body.data.metrics.remainingShares).toBe(6);
      expect(exitRes.body.data.metrics.realizedPnLInPiastres).toBe(3000000);

      // 4. Cross-tenant IDOR blocked (404)
      const idorGet = await request(app)
        .get(`/api/fractional-real-estate/${safe._id}`)
        .set('x-auth-token', tokenB);
      expect(idorGet.status).toBe(404);
    });
  });

  describe('T2: Nawy Shares Installment Plan — Schedule, Paid-Capital Net Worth, Early Resale & Cascade Delete (R1, R3, R4)', () => {
    test('generates installment schedule, uses paid capital for Net Worth, blocks rentals & premature share_sale, executes early_resale, and reverses all bridged expenditures on delete', async () => {
      // 1. Create Nawy installment position: 200k contract, 50k down payment, 4 quarterly installments @ 37.5k
      const createRes = await request(app)
        .post('/api/fractional-real-estate')
        .set('x-auth-token', tokenA)
        .set('Idempotency-Key', 'nawy-create-1')
        .send({
          provider: 'Nawy_Shares',
          fundingType: 'installment',
          propertyName: 'Zed East Off-Plan Share',
          developer: 'Ora',
          location: 'New Cairo',
          totalShares: 1,
          unitPurchasePrice: 200000,
          currentUnitPrice: 240000, // +40k informational appreciation
          purchaseDate: '2026-01-01',
          downPayment: 50000,
          installmentCount: 4,
          installmentAmount: 37500,
          firstInstallmentDate: '2026-04-01',
          cadence: 'quarterly',
          syncToLedger: true,
          paymentMethod: 'Bank',
        });

      expect(createRes.status).toBe(201);
      const nawy = createRes.body.data;
      expect(nawy.installments).toHaveLength(4);
      // Conservative Net Worth = Paid Capital Only (50,000 EGP), NOT 240,000 EGP!
      expect(nawy.metrics.netWorthEquityInPiastres).toBe(5000000);
      expect(nawy.metrics.estimatedMarketValueInPiastres).toBe(24000000);
      expect(nawy.metrics.informationalAppreciationInPiastres).toBe(4000000);

      // 2. Rentals rejected on Nawy_Shares (400)
      const badRental = await request(app)
        .post(`/api/fractional-real-estate/${nawy._id}/rentals`)
        .set('x-auth-token', tokenA)
        .send({ date: '2026-02-01', grossAmount: 5000 });
      expect(badRental.status).toBe(400);

      // 3. Pay installment #1 (37,500 EGP) -> paidToDate = 87,500 EGP; duplicate pay -> 409
      const inst1 = nawy.installments[0];
      const payRes = await request(app)
        .post(`/api/fractional-real-estate/${nawy._id}/installments/${inst1._id}/pay`)
        .set('x-auth-token', tokenA)
        .set('Idempotency-Key', 'nawy-pay-1')
        .send({ paidDate: '2026-04-01', syncToLedger: true, paymentMethod: 'Bank' });
      expect(payRes.status).toBe(200);
      expect(payRes.body.data.metrics.netWorthEquityInPiastres).toBe(8750000);
      expect(payRes.body.data.metrics.pendingInstallmentCount).toBe(3);

      const dupPayRes = await request(app)
        .post(`/api/fractional-real-estate/${nawy._id}/installments/${inst1._id}/pay`)
        .set('x-auth-token', tokenA)
        .set('Idempotency-Key', 'nawy-pay-1-dup')
        .send({ paidDate: '2026-04-02' });
      expect(dupPayRes.status).toBe(409);

      // 4. share_sale rejected while installments are still pending (400)
      const prematureSale = await request(app)
        .post(`/api/fractional-real-estate/${nawy._id}/exits`)
        .set('x-auth-token', tokenA)
        .send({
          exitType: 'share_sale',
          date: '2026-05-01',
          sharesSold: 1,
          salePrice: 100000,
        });
      expect(prematureSale.status).toBe(400);

      // 5. Early Resale: salePrice 105,000 - 5,000 fee = 100,000 net; paidToDate = 87,500 -> P&L = +12,500 EGP
      // Cancels remaining 3 pending installments!
      const earlyResale = await request(app)
        .post(`/api/fractional-real-estate/${nawy._id}/exits`)
        .set('x-auth-token', tokenA)
        .set('Idempotency-Key', 'nawy-early-resale-1')
        .send({
          exitType: 'early_resale',
          date: '2026-05-01',
          sharesSold: 1,
          salePrice: 105000,
          fees: 5000,
          syncToLedger: true,
          paymentMethod: 'Bank',
        });
      expect(earlyResale.status).toBe(201);
      expect(earlyResale.body.data.status).toBe('exited');
      expect(earlyResale.body.data.metrics.realizedPnLInPiastres).toBe(1250000);
      expect(earlyResale.body.data.metrics.pendingInstallmentCount).toBe(0);
      expect(
        earlyResale.body.data.installments.filter((i) => i.status === 'cancelled')
      ).toHaveLength(3);

      // Confirm 3 linked expenditures exist (down payment + inst1 + early resale)
      expect(await Expenditure.countDocuments({ user: userAId, deletedAt: null })).toBe(3);

      // 6. Soft-delete property -> reverses ALL 3 linked expenditures atomically
      const delRes = await request(app)
        .delete(`/api/fractional-real-estate/${nawy._id}`)
        .set('x-auth-token', tokenA);
      expect(delRes.status).toBe(200);
      expect(await Expenditure.countDocuments({ user: userAId, deletedAt: null })).toBe(0);
    });
  });
});
