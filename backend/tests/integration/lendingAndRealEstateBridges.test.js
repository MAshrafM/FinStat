// backend/tests/integration/lendingAndRealEstateBridges.test.js
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');

const lendingLoansRouter = require('../../routes/lendingLoans');
const realEstatesRouter = require('../../routes/realEstates');
const errorHandler = require('../../middleware/errorHandler');

const Person = require('../../models/Person');
const Expenditure = require('../../models/Expenditure');
const ledgerService = require('../../services/ledgerService');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-a2-8c-3';
jest.setTimeout(30000);

function makeToken(userPayload) {
  return jwt.sign({ user: userPayload }, process.env.JWT_SECRET, { algorithm: 'HS256' });
}

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/lending', lendingLoansRouter);
  app.use('/api/real-estates', realEstatesRouter);
  app.use(errorHandler);
  return app;
}

describe('Phase A2-8c-3: Optional Lending & Real Estate Ledger Bridges (Real RS)', () => {
  let app;
  let userId;
  let token;

  beforeAll(async () => {
    await connect();
    app = buildApp();
  }, 60000);

  beforeEach(async () => {
    await clearDatabase();
    userId = new mongoose.Types.ObjectId();
    token = makeToken({ id: userId.toString(), role: 'manager' });
  });

  afterAll(async () => {
    await closeDatabase();
  });

  describe('T1: Lending Cash-Ledger Bridges (R1, NFR1, NFR2)', () => {
    test('bridges loan borrow/repay to Expenditure chronologically, reverses on delete, and defaults to no-op when syncToLedger is false', async () => {
      const person = await Person.create({ user: userId, name: 'Omar Ali' });

      // 1. Create loan with syncToLedger: false (default) -> 0 expenditures
      const noSyncRes = await request(app)
        .post('/api/lending/loans')
        .set('x-auth-token', token)
        .send({
          person: person._id.toString(),
          initialAmountInPiastres: 100000,
          date: '2026-11-01',
          note: 'Unbridged loan',
        });
      expect(noSyncRes.status).toBe(201);
      expect(await Expenditure.countDocuments({ user: userId, deletedAt: null })).toBe(0);

      // 2. Create loan with syncToLedger: true, paymentMethod: 'Bank' (5,000 EGP)
      const loanRes = await request(app)
        .post('/api/lending/loans')
        .set('x-auth-token', token)
        .set('Idempotency-Key', 'loan-bridge-create-1')
        .send({
          person: person._id.toString(),
          initialAmountInPiastres: 500000,
          date: '2026-11-05',
          note: 'Bridge loan',
          syncToLedger: true,
          paymentMethod: 'Bank',
        });

      expect(loanRes.status).toBe(201);
      const loan = loanRes.body.data;
      const borrowTx = loan.transactions[0];
      expect(borrowTx.linkedExpenditureId).toBeTruthy();

      const borrowExp = await Expenditure.findById(borrowTx.linkedExpenditureId).lean();
      expect(borrowExp.transactionType).toBe('W');
      expect(borrowExp.paymentMethod).toBe('Bank');
      expect(borrowExp.transactionValueInPiastres).toBe(500000);
      expect(borrowExp.runningBalancesInPiastres.bank).toBe(-500000);
      expect(borrowExp.linkedLoanId.toString()).toBe(loan._id.toString());
      expect(borrowExp.linkedLoanTransactionId.toString()).toBe(borrowTx._id.toString());

      // 3. Add repayment (2,000 EGP) with syncToLedger: true, paymentMethod: 'Cash'
      const repayRes = await request(app)
        .post(`/api/lending/loans/${loan._id}/transactions`)
        .set('x-auth-token', token)
        .set('Idempotency-Key', 'loan-bridge-repay-1')
        .send({
          type: 'repay',
          amountInPiastres: 200000,
          date: '2026-11-10',
          note: 'Partial cash repayment',
          syncToLedger: true,
          paymentMethod: 'Cash',
        });

      expect(repayRes.status).toBe(201);
      const updatedLoan = repayRes.body.data;
      const repayTx = updatedLoan.transactions[1];
      expect(repayTx.linkedExpenditureId).toBeTruthy();

      const repayExp = await Expenditure.findById(repayTx.linkedExpenditureId).lean();
      expect(repayExp.transactionType).toBe('T');
      expect(repayExp.paymentMethod).toBe('Cash');
      expect(repayExp.transactionValueInPiastres).toBe(200000);
      expect(repayExp.runningBalancesInPiastres.cash).toBe(200000);
      expect(repayExp.runningBalancesInPiastres.bank).toBe(-500000);

      // 4. Delete repayment -> reverses Cash +2000 expenditure
      const delTxRes = await request(app)
        .delete(`/api/lending/loans/${loan._id}/transactions/${repayTx._id}`)
        .set('x-auth-token', token);
      expect(delTxRes.status).toBe(200);

      const deletedRepayExp = await Expenditure.findById(repayTx.linkedExpenditureId)
        .setOptions({ includeDeleted: true })
        .lean();
      expect(deletedRepayExp.deletedAt).not.toBeNull();

      // 5. Delete loan -> reverses Bank -5000 expenditure
      const delLoanRes = await request(app)
        .delete(`/api/lending/loans/${loan._id}`)
        .set('x-auth-token', token);
      expect(delLoanRes.status).toBe(200);

      const deletedBorrowExp = await Expenditure.findById(borrowTx.linkedExpenditureId)
        .setOptions({ includeDeleted: true })
        .lean();
      expect(deletedBorrowExp.deletedAt).not.toBeNull();
      expect(await Expenditure.countDocuments({ user: userId, deletedAt: null })).toBe(0);
    });
  });

  describe('T2: Real Estate Cash-Ledger Bridges & Direct-Edit/Delete Guards (R2, NFR1, NFR2)', () => {
    test('bridges purchase and sale to Expenditure, blocks direct ledger edit/delete (400), and reverses both on property delete', async () => {
      // 1. Create Real Estate with syncToLedger: false -> 0 expenditures
      const noSyncRes = await request(app)
        .post('/api/real-estates')
        .set('x-auth-token', token)
        .send({
          name: 'Unbridged Studio',
          type: 'Residential',
          purchasePrice: 500000,
          currentValuation: 600000,
          purchaseDate: '2026-10-01',
        });
      expect(noSyncRes.status).toBe(201);
      expect(await Expenditure.countDocuments({ user: userId, deletedAt: null })).toBe(0);

      // 2. Create Real Estate with syncToLedger: true (1,500,000 EGP Bank outflow)
      const createRes = await request(app)
        .post('/api/real-estates')
        .set('x-auth-token', token)
        .set('Idempotency-Key', 're-bridge-create-1')
        .send({
          name: 'New Cairo Apt',
          type: 'Residential',
          purchasePrice: 1500000,
          currentValuation: 1600000,
          purchaseDate: '2026-11-01',
          syncToLedger: true,
          paymentMethod: 'Bank',
        });

      expect(createRes.status).toBe(201);
      const property = createRes.body;
      expect(property.linkedPurchaseExpenditureId).toBeTruthy();

      const purchaseExp = await Expenditure.findById(property.linkedPurchaseExpenditureId).lean();
      expect(purchaseExp.transactionType).toBe('S');
      expect(purchaseExp.transactionValueInPiastres).toBe(150000000);
      expect(purchaseExp.runningBalancesInPiastres.bank).toBe(-150000000);
      expect(purchaseExp.linkedRealEstateId.toString()).toBe(property._id.toString());

      // 3. Direct edit AND direct delete on bridged expenditure must fail with 400
      await expect(
        ledgerService.updateExpenditure({
          userId: userId.toString(),
          id: purchaseExp._id.toString(),
          data: { description: 'Manual tamper' },
          canModify: true,
        })
      ).rejects.toMatchObject({ statusCode: 400 });

      await expect(
        ledgerService.deleteExpenditure({
          userId: userId.toString(),
          id: purchaseExp._id.toString(),
          canModify: true,
        })
      ).rejects.toMatchObject({ statusCode: 400 });

      // 4. Update property to Sold with syncToLedger: true (1,800,000 EGP Bank inflow)
      const saleRes = await request(app)
        .put(`/api/real-estates/${property._id}`)
        .set('x-auth-token', token)
        .send({
          status: 'Sold',
          sellingPrice: 1800000,
          sellingDate: '2026-11-15',
          syncToLedger: true,
          paymentMethod: 'Bank',
        });

      expect(saleRes.status).toBe(200);
      const soldProp = saleRes.body;
      expect(soldProp.linkedSaleExpenditureId).toBeTruthy();

      const saleExp = await Expenditure.findById(soldProp.linkedSaleExpenditureId).lean();
      expect(saleExp.transactionType).toBe('T');
      expect(saleExp.transactionValueInPiastres).toBe(180000000);
      // Net bank balance: -1,500,000 + 1,800,000 = +300,000 EGP (30,000,000 piastres)
      expect(saleExp.runningBalancesInPiastres.bank).toBe(30000000);

      // 5. Soft-delete property -> reverses BOTH purchase and sale expenditures
      const delRes = await request(app)
        .delete(`/api/real-estates/${property._id}`)
        .set('x-auth-token', token);
      expect(delRes.status).toBe(200);

      const deletedPurchase = await Expenditure.findById(property.linkedPurchaseExpenditureId)
        .setOptions({ includeDeleted: true })
        .lean();
      const deletedSale = await Expenditure.findById(soldProp.linkedSaleExpenditureId)
        .setOptions({ includeDeleted: true })
        .lean();
      expect(deletedPurchase.deletedAt).not.toBeNull();
      expect(deletedSale.deletedAt).not.toBeNull();
      expect(await Expenditure.countDocuments({ user: userId, deletedAt: null })).toBe(0);
    });
  });
});
