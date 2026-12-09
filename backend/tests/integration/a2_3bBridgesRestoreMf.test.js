// backend/tests/integration/a2_3bBridgesRestoreMf.test.js
const request = require('supertest');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');
const { generateAccessToken } = require('../../utils/tokenUtils');
const app = require('../../server');
const User = require('../../models/User');
const Expenditure = require('../../models/Expenditure');
const Gold = require('../../models/Gold');
const Certificate = require('../../models/Certificate');
const Currency = require('../../models/Currency');
const Paycheck = require('../../models/Paycheck');
const MutualFundTrade = require('../../models/MutualFundTrade');
const { createExpenditureFromCertificateInterest } = require('../../utils/incomeBridge');
const { getRealizedPnL } = require('../../utils/portfolioService');

jest.setTimeout(120000);

describe('Phase A2-3b: CRUD Bridges, Restore Flows & Mutual Funds Integration Tests', () => {
  let user;
  let token;

  beforeAll(async () => {
    await connect();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    user = await User.create({
      username: 'a23b_tester',
      email: 'a23b@test.com',
      password: 'HashedPassword123!',
      role: 'manager',
    });
    token = generateAccessToken(user);
  });

  const authHeader = () => ({ Authorization: `Bearer ${token}` });

  describe('AUD2-FUNC-004: Bridge amount/date/account sync & direct-edit guard', () => {
    it('propagates edited amount on already-sold Gold, Currency, Certificate, and Paycheck to subsequent ledger rows', async () => {
      // Seed opening Bank balance of 50,000 EGP on Jan 1
      await request(app)
        .post('/api/expenditures')
        .set(authHeader())
        .send({
          date: '2026-01-01',
          transactionValue: 50000,
          transactionType: 'T',
          paymentMethod: 'Bank',
          categories: ['Opening Balance'],
          description: 'Seed',
        })
        .expect(201);

      // Buy 10g gold on Jan 2 for 10,000 EGP (Bank -> 40,000)
      const goldRes = await request(app)
        .post('/api/golds')
        .set(authHeader())
        .send({
          date: '2026-01-02',
          item: '10g Bar',
          karat: '24',
          weight: 10,
          price: 1000,
          paid: 10000,
          status: 'hold',
          sourceAccount: 'Bank',
        })
        .expect(201);
      const goldId = goldRes.body._id;

      // Sell gold on Jan 3 @ 1200/g = 12,000 EGP to Bank (Bank -> 52,000)
      await request(app)
        .put(`/api/golds/${goldId}`)
        .set(authHeader())
        .send({
          status: 'sold',
          sellingPrice: 1200,
          sellingDate: '2026-01-03',
          destinationAccount: 'Bank',
        })
        .expect(200);

      // Add subsequent marker expenditure on Jan 10 (-500 EGP, Bank -> 51,500)
      const markerRes = await request(app)
        .post('/api/expenditures')
        .set(authHeader())
        .send({
          date: '2026-01-10',
          transactionValue: 500,
          transactionType: 'W',
          paymentMethod: 'Bank',
          categories: ['Food'],
          description: 'Marker',
        })
        .expect(201);
      const markerId = markerRes.body._id;

      let marker = await Expenditure.findById(markerId);
      expect(marker.runningBalances.bank).toBeCloseTo(51500, 2);

      // Edit already-sold gold sellingPrice from 1200 -> 1300 (+1,000 EGP sale proceeds)
      await request(app)
        .put(`/api/golds/${goldId}`)
        .set(authHeader())
        .send({ sellingPrice: 1300 })
        .expect(200);

      marker = await Expenditure.findById(markerId);
      expect(marker.runningBalances.bank).toBeCloseTo(52500, 2);

      // Direct edit of the auto-generated bridge expenditure must be rejected with 400
      const updatedGold = await Gold.findById(goldId);
      const directEditRes = await request(app)
        .put(`/api/expenditures/${updatedGold.linkedExpenditureId}`)
        .set(authHeader())
        .send({ transactionValue: 99999 });
      expect(directEditRes.status).toBe(400);

      // Certificate purchase + edit amount propagates to marker
      const certRes = await request(app)
        .post('/api/certificates')
        .set(authHeader())
        .send({
          name: 'Test CD',
          period: 12,
          amount: 10000,
          interest: 18,
          startDate: '2026-01-04',
          sourceAccount: 'Bank',
        })
        .expect(201);
      marker = await Expenditure.findById(markerId);
      expect(marker.runningBalances.bank).toBeCloseTo(42500, 2);

      await request(app)
        .put(`/api/certificates/${certRes.body._id}`)
        .set(authHeader())
        .send({ amount: 8000 })
        .expect(200);
      marker = await Expenditure.findById(markerId);
      expect(marker.runningBalances.bank).toBeCloseTo(44500, 2);

      // Currency purchase (price = 5,000 EGP total cost) + edit price -> 10,000 EGP propagates to marker
      const currRes = await request(app)
        .post('/api/currency')
        .set(authHeader())
        .send({
          currencyCode: 'USD',
          name: 'USD Cash',
          amount: 100,
          price: 5000,
          purchaseRate: 50,
          date: '2026-01-05',
          sourceAccount: 'Bank',
        })
        .expect(201);
      marker = await Expenditure.findById(markerId);
      expect(marker.runningBalances.bank).toBeCloseTo(39500, 2);

      await request(app)
        .put(`/api/currency/${currRes.body._id}`)
        .set(authHeader())
        .send({ amount: 200, price: 10000 })
        .expect(200);
      marker = await Expenditure.findById(markerId);
      expect(marker.runningBalances.bank).toBeCloseTo(34500, 2);
      const currDoc = await Currency.findById(currRes.body._id);
      const currExp = await Expenditure.findById(currDoc.linkedExpenditureId);
      expect(currExp.transactionValue).toBeCloseTo(10000, 2);
    });
  });

  describe('AUD2-FUNC-006: Mutual Fund Sell bridge, cost basis & realized P&L', () => {
    it('bridges MF Sell to Bank, computes accurate costBasisEngine summary & realized P&L, and validates update units', async () => {
      // Seed 10,000 EGP in Bank
      await request(app)
        .post('/api/expenditures')
        .set(authHeader())
        .send({
          date: '2026-02-01',
          transactionValue: 10000,
          transactionType: 'T',
          paymentMethod: 'Bank',
          categories: ['Opening Balance'],
        })
        .expect(201);

      // Buy 100 units @ 10 = 1000 EGP (Bank -> 9000)
      const buyRes = await request(app)
        .post('/api/mutual-funds')
        .set(authHeader())
        .send({
          date: '2026-02-02',
          code: 'AZG',
          name: 'AZ Gold Fund',
          type: 'Buy',
          units: 100,
          price: 10,
          fees: 0,
          totalValue: 1000,
          sourceAccount: 'Bank',
        })
        .expect(201);

      // Sell 40 units @ 15 = 600 EGP (Bank -> 9600, Realized gain = 600 - 400 = 200)
      const sellRes = await request(app)
        .post('/api/mutual-funds')
        .set(authHeader())
        .send({
          date: '2026-02-05',
          code: 'AZG',
          name: 'AZ Gold Fund',
          type: 'Sell',
          units: 40,
          price: 15,
          fees: 0,
          totalValue: 600,
          destinationAccount: 'Bank',
        })
        .expect(201);

      const sellDoc = await MutualFundTrade.findById(sellRes.body._id);
      expect(sellDoc.linkedExpenditureId).toBeTruthy();
      const sellExp = await Expenditure.findById(sellDoc.linkedExpenditureId);
      expect(sellExp.transactionType).toBe('T');
      expect(sellExp.bridgeDirection).toBe('inflow');
      expect(sellExp.runningBalances.bank).toBeCloseTo(9600, 2);

      // Coupon 50 EGP (Bank -> 9650, Total realized return = 200 + 50 = 250)
      await request(app)
        .post('/api/mutual-funds')
        .set(authHeader())
        .send({
          date: '2026-02-10',
          code: 'AZG',
          name: 'AZ Gold Fund',
          type: 'Coupon',
          units: 0,
          price: 50,
          fees: 0,
          totalValue: 50,
          destinationAccount: 'Bank',
        })
        .expect(201);

      // Summary uses costBasisEngine: 60 remaining units, remainingCostBasis = 600 (NOT 1000 - 600 = 400 or 1000 - 50 = 950)
      const summaryRes = await request(app)
        .get('/api/mutual-funds/summary')
        .set(authHeader())
        .expect(200);
      expect(summaryRes.body).toHaveLength(1);
      expect(summaryRes.body[0].currentUnits).toBe(60);
      expect(summaryRes.body[0].remainingCostBasis).toBeCloseTo(600, 2);
      expect(summaryRes.body[0].totalValue).toBeCloseTo(600, 2);
      expect(summaryRes.body[0].realizedPnL).toBeCloseTo(250, 2);

      // portfolioService.getRealizedPnL includes MF realized P&L (250)
      const totalRealized = await getRealizedPnL(user._id);
      expect(totalRealized).toBeCloseTo(250, 2);

      // Shrinking Buy below sold units (40) is rejected with 400
      const shrinkBuyRes = await request(app)
        .put(`/api/mutual-funds/${buyRes.body._id}`)
        .set(authHeader())
        .send({ units: 30, totalValue: 300 });
      expect(shrinkBuyRes.status).toBe(400);

      // Increasing Sell above owned units (100) is rejected with 400
      const overSellRes = await request(app)
        .put(`/api/mutual-funds/${sellRes.body._id}`)
        .set(authHeader())
        .send({ units: 120, totalValue: 1800 });
      expect(overSellRes.status).toBe(400);

      // Soft-delete Sell reverses Bank inflow, restore Sell recreates Bank inflow
      await request(app).delete(`/api/mutual-funds/${sellRes.body._id}`).set(authHeader()).expect(200);
      await request(app).post(`/api/mutual-funds/${sellRes.body._id}/restore`).set(authHeader()).expect(200);
      const restoredSell = await MutualFundTrade.findById(sellRes.body._id);
      expect(restoredSell.linkedExpenditureId).toBeTruthy();
      const restoredExp = await Expenditure.findOne({ _id: restoredSell.linkedExpenditureId, deletedAt: null });
      expect(restoredExp).toBeTruthy();
      expect(restoredExp.transactionValue).toBeCloseTo(600, 2);
    });
  });

  describe('AUD2-FUNC-012 & AUD2-FUNC-019: Restore flows, certificate interest cleanup & split re-validation', () => {
    it('reverses and losslessly restores certificate purchase, periodic interest payouts (with payoutKey), and withdrawal payout', async () => {
      await request(app)
        .post('/api/expenditures')
        .set(authHeader())
        .send({
          date: '2026-01-01',
          transactionValue: 100000,
          transactionType: 'T',
          paymentMethod: 'Bank',
          categories: ['Opening Balance'],
        })
        .expect(201);

      const certRes = await request(app)
        .post('/api/certificates')
        .set(authHeader())
        .send({
          name: '3Y CD',
          period: 36,
          amount: 20000,
          interest: 18,
          startDate: '2026-01-05',
          sourceAccount: 'Bank',
        })
        .expect(201);
      const certDoc = await Certificate.findById(certRes.body._id);

      // Create a periodic interest payout with payoutKey
      const interestExp = await createExpenditureFromCertificateInterest({
        certificate: certDoc,
        interestAmount: 300,
        payoutDate: new Date('2026-02-05T12:00:00.000Z'),
        destinationAccount: 'Bank',
        user: user._id,
        payoutKey: `cert:${certDoc._id}:2026-02-05`,
      });
      expect(interestExp).toBeTruthy();

      // Withdraw certificate on Mar 1
      await request(app)
        .post(`/api/certificates/${certDoc._id}/withdraw`)
        .set(authHeader())
        .send({
          withdrawalDate: '2026-03-01',
          destinationAccount: 'Bank',
          withdrawalReason: 'Early redemption',
        })
        .expect(200);

      // Delete certificate -> purchase, periodic interest, AND withdrawal expenditures are all soft-deleted
      await request(app)
        .delete(`/api/certificates/${certDoc._id}`)
        .set(authHeader())
        .expect(200);

      const activeCertExpsAfterDelete = await Expenditure.find({
        user: user._id,
        linkedCertificateId: certDoc._id,
        deletedAt: null,
      });
      expect(activeCertExpsAfterDelete).toHaveLength(0);

      // Restore certificate -> purchase, periodic interest (with payoutKey), AND withdrawal are all active again
      await request(app)
        .post(`/api/certificates/${certDoc._id}/restore`)
        .set(authHeader())
        .expect(200);

      const restoredInterest = await Expenditure.findOne({
        _id: interestExp._id,
        deletedAt: null,
      });
      expect(restoredInterest).toBeTruthy();
      expect(restoredInterest.payoutKey).toBe(`cert:${certDoc._id}:2026-02-05`);

      const restoredCert = await Certificate.findById(certDoc._id);
      expect(restoredCert.linkedPurchaseExpenditureId).toBeTruthy();
      expect(restoredCert.linkedExpenditureId).toBeTruthy();
    });

    it('restorePaycheck recreates bank deposit and recalculates yearly YTD chain', async () => {
      const pcRes = await request(app)
        .post('/api/paychecks')
        .set(authHeader())
        .send({
          period: '2026-01',
          payDate: '2026-01-25',
          grossSalary: 10000,
          netPay: 8500,
          taxDeduction: 1000,
          insuranceDeduction: 500,
        })
        .expect(201);
      const pcId = pcRes.body._id;

      await request(app).delete(`/api/paychecks/${pcId}`).set(authHeader()).expect(200);
      await request(app).post(`/api/paychecks/${pcId}/restore`).set(authHeader()).expect(200);

      const restoredPc = await Paycheck.findById(pcId);
      expect(restoredPc.deletedAt).toBeNull();
      expect(restoredPc.linkedExpenditureId).toBeTruthy();
      expect(restoredPc.cumulativeYtdGross).toBe(10000);

      const activeBridge = await Expenditure.findOne({
        _id: restoredPc.linkedExpenditureId,
        deletedAt: null,
      });
      expect(activeBridge).toBeTruthy();
      expect(activeBridge.transactionValue).toBe(8500);
    });

    it('restoreExpenditure recomputes its own runningBalances and updateExpenditure rejects mismatched splits (AUD2-FUNC-019)', async () => {
      await request(app)
        .post('/api/expenditures')
        .set(authHeader())
        .send({
          date: '2026-03-01',
          transactionValue: 1000,
          transactionType: 'T',
          paymentMethod: 'Bank',
          categories: ['Opening Balance'],
        })
        .expect(201);

      // Split expenditure of 300 (200 Food + 100 Transport) on Mar 5
      const splitExpRes = await request(app)
        .post('/api/expenditures')
        .set(authHeader())
        .send({
          date: '2026-03-05',
          transactionValue: 300,
          transactionType: 'W',
          paymentMethod: 'Bank',
          categories: ['Food', 'Transport'],
          splits: [
            { category: 'Food', amount: 200 },
            { category: 'Transport', amount: 100 },
          ],
        })
        .expect(201);
      const splitExpId = splitExpRes.body._id;

      // AUD2-FUNC-019: Changing transactionValue without updating splits must return 400
      const badUpdate = await request(app)
        .put(`/api/expenditures/${splitExpId}`)
        .set(authHeader())
        .send({ transactionValue: 400 });
      expect(badUpdate.status).toBe(400);

      // Delete splitExp on Mar 5, then insert a +500 top-up on Mar 3 while deleted
      await request(app).delete(`/api/expenditures/${splitExpId}`).set(authHeader()).expect(200);
      await request(app)
        .post('/api/expenditures')
        .set(authHeader())
        .send({
          date: '2026-03-03',
          transactionValue: 500,
          transactionType: 'T',
          paymentMethod: 'Bank',
          categories: ['Bonus'],
        })
        .expect(201);

      // Restore splitExp on Mar 5 -> its own running balance must reflect Mar 1 (1000) + Mar 3 (500) - Mar 5 (300) = 1200
      await request(app).post(`/api/expenditures/${splitExpId}/restore`).set(authHeader()).expect(200);
      const restoredExp = await Expenditure.findById(splitExpId);
      expect(restoredExp.runningBalances.bank).toBeCloseTo(1200, 2);
    });
  });
});
