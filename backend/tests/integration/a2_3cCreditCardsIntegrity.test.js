// backend/tests/integration/a2_3cCreditCardsIntegrity.test.js
const request = require('supertest');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');
const { generateAccessToken } = require('../../utils/tokenUtils');
const app = require('../../server');
const User = require('../../models/User');
const CreditCard = require('../../models/CreditCard');
const CardTransaction = require('../../models/CardTransaction');
const CardPayment = require('../../models/CardPayment');
const Expenditure = require('../../models/Expenditure');
const Person = require('../../models/Person');
const Loan = require('../../models/Loan');
const { reconcileCycle } = require('../../utils/reconciliationEngine');

jest.setTimeout(120000);

describe('Phase A2-3c: Credit Cards Service, Payments, Cycles & Cascade Integrity', () => {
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
      username: 'a23c_tester',
      email: 'a23c@test.com',
      password: 'HashedPassword123!',
      role: 'manager',
    });
    token = generateAccessToken(user);
  });

  const authHeader = () => ({ Authorization: `Bearer ${token}` });

  const seedBankOpening = async (amount = 50000, date = '2026-01-01') => {
    await request(app)
      .post('/api/expenditures')
      .set(authHeader())
      .send({
        date,
        transactionValue: amount,
        transactionType: 'T',
        paymentMethod: 'Bank',
        categories: ['Opening Balance'],
      })
      .expect(201);
  };

  describe('AUD2-FUNC-005 & AUD2-TX-008: Payment allocations, update, delete, restore & overpayment guard', () => {
    it('allocates POST /payments FIFO, syncs PUT/DELETE/restore with CardTransaction & Bank Expenditure, and rejects partial overpayment', async () => {
      await seedBankOpening(50000, '2026-01-01');

      const cardRes = await request(app)
        .post('/api/credit-cards/cards')
        .set(authHeader())
        .send({
          name: 'CIB Platinum',
          bank: 'CIB',
          last4: '3101',
          limit: 20000,
          billingCycleDay: 25,
          statementCloseDay: 25,
          paymentDueDay: 15,
          minimumPaymentPercent: 5,
        })
        .expect(201);
      const cardId = cardRes.body._id;

      // Purchase #1: 1,000 EGP
      const tx1Res = await request(app)
        .post('/api/credit-cards/transactions')
        .set(authHeader())
        .send({
          card: cardId,
          description: 'Groceries',
          category: 'Food',
          amount: 1000,
          date: '2026-02-05',
          type: 'Purchase',
        })
        .expect(201);
      const tx1Id = tx1Res.body._id;

      // Purchase #2: 2,000 EGP
      const tx2Res = await request(app)
        .post('/api/credit-cards/transactions')
        .set(authHeader())
        .send({
          card: cardId,
          description: 'Electronics',
          category: 'Shopping',
          amount: 2000,
          date: '2026-02-10',
          type: 'Purchase',
        })
        .expect(201);
      const tx2Id = tx2Res.body._id;

      // Partial overpayment on tx1 (1500 > 1000) MUST be rejected with 400 and leave Bank/tx untouched
      const overpayRes = await request(app)
        .post('/api/credit-cards/payments/partial')
        .set(authHeader())
        .send({
          transactionId: tx1Id,
          amount: 1500,
          paymentSource: 'Bank',
        });
      expect(overpayRes.status).toBe(400);
      expect((await CardTransaction.findById(tx1Id)).paidAmount).toBe(0);

      // Targeted partial payment on tx2 (500 EGP)
      const partialRes = await request(app)
        .post('/api/credit-cards/payments/partial')
        .set(authHeader())
        .send({
          transactionId: tx2Id,
          amount: 500,
          paymentSource: 'Bank',
        })
        .expect(200);
      const partialPayId = partialRes.body.payment._id;

      expect((await CardTransaction.findById(tx2Id)).paidAmount).toBe(500);
      expect((await CardTransaction.findById(tx2Id)).status).toBe('Partial');

      // Update targeted payment from 500 -> 800 preserves target tx2 and updates linked Bank Expenditure
      await request(app)
        .put(`/api/credit-cards/payments/${partialPayId}`)
        .set(authHeader())
        .send({ amount: 800 })
        .expect(200);

      expect((await CardTransaction.findById(tx1Id)).paidAmount).toBe(0); // tx1 untouched!
      expect((await CardTransaction.findById(tx2Id)).paidAmount).toBe(800);
      const updatedPay = await CardPayment.findById(partialPayId);
      const linkedExp = await Expenditure.findById(updatedPay.linkedExpenditureId);
      expect(linkedExp.transactionValue).toBe(800);
      expect(linkedExp.runningBalances.bank).toBeCloseTo(49200, 2);

      // Delete payment -> reverses tx2 paidAmount back to 0 and status back to Due
      await request(app)
        .delete(`/api/credit-cards/payments/${partialPayId}`)
        .set(authHeader())
        .expect(200);
      expect((await CardTransaction.findById(tx2Id)).paidAmount).toBe(0);
      expect((await CardTransaction.findById(tx2Id)).status).toBe('Due');

      // Restore payment -> re-applies to target tx2 (NOT tx1) and recreates linked Expenditure
      await request(app)
        .post(`/api/credit-cards/payments/${partialPayId}/restore`)
        .set(authHeader())
        .expect(200);
      expect((await CardTransaction.findById(tx1Id)).paidAmount).toBe(0);
      expect((await CardTransaction.findById(tx2Id)).paidAmount).toBe(800);
      const restoredPay = await CardPayment.findById(partialPayId);
      expect(restoredPay.linkedExpenditureId).toBeTruthy();

      // General POST /payments (1200 EGP) allocates FIFO: 1000 to tx1 (Paid) + 200 to tx2 (1000/2000 Partial)
      await request(app)
        .post('/api/credit-cards/payments')
        .set(authHeader())
        .send({
          card: cardId,
          amount: 1200,
          date: '2026-02-15',
          paymentSource: 'Bank',
        })
        .expect(201);

      expect((await CardTransaction.findById(tx1Id)).status).toBe('Paid');
      expect((await CardTransaction.findById(tx2Id)).paidAmount).toBe(1000);
    });
  });

  describe('AUD2-BE-002 & AUD2-FUNC-014: Read-only GET /due & unified UTC summaries', () => {
    it('GET /transactions/due/:cardId executes zero DB writes and /summary/:cardId matches /overall-summary', async () => {
      const cardRes = await request(app)
        .post('/api/credit-cards/cards')
        .set(authHeader())
        .send({
          name: 'NBK World',
          bank: 'NBK',
          last4: '3102',
          limit: 30000,
          billingCycleDay: 25,
          statementCloseDay: 25,
          paymentDueDay: 15,
          minimumPaymentPercent: 5,
        })
        .expect(201);
      const cardId = cardRes.body._id;
      await CreditCard.updateOne({ _id: cardId }, { $set: { minimumPaymentFixed: 250 } });

      // Zero balance -> minimumPaymentDue MUST be 0 (not minimumPaymentFixed = 250)
      const zeroSummary = await request(app)
        .get(`/api/credit-cards/summary/${cardId}`)
        .set(authHeader())
        .expect(200);
      expect(zeroSummary.body.outstandingBalance).toBe(0);
      expect(zeroSummary.body.minimumPaymentDue).toBe(0);

      // Seed a stale-cycle installment (lastCycleReset in the past with cyclePaidInPiastres = 50000)
      const staleResetDate = new Date('2024-01-01T00:00:00.000Z');
      const inst = await CardTransaction.create({
        user: user._id,
        card: cardId,
        description: 'Laptop Installment',
        category: 'Electronics',
        amount: 6000,
        amountInPiastres: 600000,
        date: new Date(),
        type: 'Installment',
        status: 'Partial',
        paidAmount: 1000,
        paidAmountInPiastres: 100000,
        installmentDetails: {
          months: 6,
          monthlyPrincipal: 1000,
          monthlyPrincipalInPiastres: 100000,
          cyclePaidInPiastres: 50000,
          lastCycleReset: staleResetDate,
        },
      });

      // GET /transactions/due/:cardId treats stale cyclePaid as 0 in memory WITHOUT mutating DB
      const dueRes = await request(app)
        .get(`/api/credit-cards/transactions/due/${cardId}`)
        .set(authHeader())
        .expect(200);
      expect(dueRes.body).toHaveLength(1);
      expect(dueRes.body[0].amountDue).toBe(1000);

      const instAfterGet = await CardTransaction.findById(inst._id);
      expect(instAfterGet.installmentDetails.cyclePaidInPiastres).toBe(50000);
      expect(instAfterGet.installmentDetails.lastCycleReset.getTime()).toBe(staleResetDate.getTime());

      // /summary/:cardId and /overall-summary return identical due amounts & no installment double-count
      const [cardSum, overallSum] = await Promise.all([
        request(app).get(`/api/credit-cards/summary/${cardId}`).set(authHeader()).expect(200),
        request(app).get('/api/credit-cards/overall-summary').set(authHeader()).expect(200),
      ]);
      expect(cardSum.body.amountDueThisMonth).toBe(1000);
      expect(overallSum.body.totalDueThisMonth).toBe(cardSum.body.amountDueThisMonth);
      // Pure installment card (purchaseBalance = 0) -> minimumPaymentDue === totalInstallmentDue (1000, not 1000 + 250)
      expect(cardSum.body.minimumPaymentDue).toBe(1000);
    });
  });

  describe('AUD2-FUNC-015: Chronological reconciliationEngine for installments & refunds', () => {
    it('charges only current-cycle installment principal even after installment is Paid and subtracts Refund rows', async () => {
      const card = await CreditCard.create({
        user: user._id,
        name: 'Reconcile Card',
        bank: 'CIB',
        limit: 50000,
        billingCycleDay: 25,
        statementCloseDay: 25,
        paymentDueDay: 15,
      });

      // 3-month installment of 3000 EGP starting Feb 10 (1000 EGP/mo: Feb 10, Mar 10, Apr 10), ALREADY marked Paid
      await CardTransaction.create({
        user: user._id,
        card: card._id,
        description: 'Phone',
        amount: 3000,
        amountInPiastres: 300000,
        date: new Date('2026-02-10T12:00:00.000Z'),
        type: 'Installment',
        status: 'Paid',
        paidAmount: 3000,
        paidAmountInPiastres: 300000,
        installmentDetails: { months: 3, monthlyPrincipal: 1000, monthlyPrincipalInPiastres: 100000 },
      });

      // Normal purchase of 500 EGP in Feb cycle
      await CardTransaction.create({
        user: user._id,
        card: card._id,
        description: 'Coffee',
        amount: 500,
        amountInPiastres: 50000,
        date: new Date('2026-02-15T12:00:00.000Z'),
        type: 'Purchase',
      });

      // Legacy/imported Refund row (-200 EGP) inserted directly
      await CardTransaction.collection.insertOne({
        user: user._id,
        card: card._id,
        description: 'Merchant Refund',
        amount: 200,
        amountInPiastres: 20000,
        date: new Date('2026-02-18T12:00:00.000Z'),
        type: 'Refund',
        deletedAt: null,
      });

      // Reconcile Feb cycle (Jan 26 -> Feb 25): 1000 (Month 1 installment) + 500 (Purchase) - 200 (Refund) = 1300
      const result = await reconcileCycle(
        card,
        new Date('2026-01-26T00:00:00.000Z'),
        new Date('2026-02-25T23:59:59.999Z'),
        1300,
        user._id
      );

      expect(result.totalTransactions).toBe(1300);
      expect(result.expectedBalance).toBe(1300);
      expect(result.isReconciled).toBe(true);
    });
  });

  describe('AUD2-DB-009: Cascade soft-delete on CreditCard and Person', () => {
    it('cascades soft-delete from CreditCard to child transactions/payments and from Person to settled loans', async () => {
      const cardRes = await request(app)
        .post('/api/credit-cards/cards')
        .set(authHeader())
        .send({ name: 'Cascade Card', bank: 'CIB', last4: '3103', limit: 10000, billingCycleDay: 25 })
        .expect(201);
      const cardId = cardRes.body._id;

      const txRes = await request(app)
        .post('/api/credit-cards/transactions')
        .set(authHeader())
        .send({ card: cardId, description: 'Item', amount: 400, date: '2026-02-01', type: 'Purchase' })
        .expect(201);

      const payRes = await request(app)
        .post('/api/credit-cards/payments')
        .set(authHeader())
        .send({ card: cardId, amount: 400, date: '2026-02-02', paymentSource: 'Bank' })
        .expect(201);

      await request(app).delete(`/api/credit-cards/cards/${cardId}`).set(authHeader()).expect(200);

      expect((await CardTransaction.findById(txRes.body._id)).deletedAt).not.toBeNull();
      expect((await CardPayment.findById(payRes.body._id)).deletedAt).not.toBeNull();

      // Lending Person cascade soft-delete on repaid loan
      const person = await Person.create({ user: user._id, name: 'Repaid Friend' });
      const settledLoan = await Loan.create({
        user: user._id,
        person: person._id,
        status: 'Repaid',
        transactions: [
          { type: 'borrow', amountInPiastres: 10000, date: new Date('2026-01-01T12:00:00.000Z') },
          { type: 'repay', amountInPiastres: 10000, date: new Date('2026-01-10T12:00:00.000Z') },
        ],
      });

      await request(app).delete(`/api/lending/persons/${person._id}`).set(authHeader()).expect(200);

      expect((await Person.findById(person._id)).deletedAt).not.toBeNull();
      expect((await Loan.findById(settledLoan._id)).deletedAt).not.toBeNull();
    });
  });
});
