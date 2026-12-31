// backend/tests/integration/smsIngestApi.test.js
const request = require('supertest');
const { connect, clearDatabase, closeDatabase } = require('../helpers/testDbReplSet');
const { createUserWithToken } = require('../helpers/authFixtures');
const app = require('../../server');
const User = require('../../models/User');
const BankAccount = require('../../models/BankAccount');
const CreditCard = require('../../models/CreditCard');
const CardTransaction = require('../../models/CardTransaction');
const Expenditure = require('../../models/Expenditure');
const CategorizationRule = require('../../models/CategorizationRule');
const PendingSmsTransaction = require('../../models/PendingSmsTransaction');
const { logger } = require('../../utils/logger');

jest.setTimeout(60000);

describe('SMS & Notification Ingest API + Unified last4 Integration Tests (R1-R12)', () => {
  let managerUser;
  let managerAuth;
  let viewerAuth;
  let otherAuth;

  beforeAll(async () => {
    await connect();
    await Promise.all([
      BankAccount.init(),
      CreditCard.init(),
      CardTransaction.init(),
      Expenditure.init(),
      PendingSmsTransaction.init(),
    ]);
  });

  afterAll(async () => {
    await closeDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    const manager = await createUserWithToken({ role: 'manager', username: 'sms_mgr' });
    managerUser = manager.user;
    managerAuth = manager.authHeader;

    const viewer = await createUserWithToken({
      role: 'viewer',
      username: 'sms_view',
      managedBy: managerUser._id,
    });
    viewerAuth = viewer.authHeader;

    const other = await createUserWithToken({ role: 'manager', username: 'sms_other' });
    otherAuth = other.authHeader;
  });

  describe('T1 (R1): Unified last4 validation & cross-collection uniqueness', () => {
    it('enforces required 4-digit last4 on CreditCard, Bank, Prepaid; optional on Cash/EWallet; rejects cross-collection duplicates with 409', async () => {
      // CreditCard without last4 -> 400
      const noLast4Card = await request(app)
        .post('/api/credit-cards/cards')
        .set('Authorization', managerAuth)
        .send({ name: 'NBE Titanium', bank: 'NBE', limit: 50000, billingCycleDay: 25 });
      expect(noLast4Card.status).toBe(400);

      // Valid CreditCard with last4 = 1111 -> 201
      const validCard = await request(app)
        .post('/api/credit-cards/cards')
        .set('Authorization', managerAuth)
        .send({ name: 'NBE Titanium', bank: 'NBE', last4: '1111', limit: 50000, billingCycleDay: 25 });
      expect(validCard.status).toBe(201);
      expect(validCard.body.last4).toBe('1111');

      // Bank account without last4 -> 400
      const noLast4Bank = await request(app)
        .post('/api/bank-accounts')
        .set('Authorization', managerAuth)
        .send({ name: 'NBE Main', accountType: 'Bank', openingBalance: 10000 });
      expect(noLast4Bank.status).toBe(400);

      // Bank account reusing CreditCard's last4 (1111) -> 409 Conflict
      const dupBank = await request(app)
        .post('/api/bank-accounts')
        .set('Authorization', managerAuth)
        .send({ name: 'NBE Main', accountType: 'Bank', last4: '1111', openingBalance: 10000 });
      expect(dupBank.status).toBe(409);

      // Cash & EWallet without last4 -> 201
      const cashRes = await request(app)
        .post('/api/bank-accounts')
        .set('Authorization', managerAuth)
        .send({ name: 'Pocket Cash', accountType: 'Cash', openingBalance: 500 });
      expect(cashRes.status).toBe(201);

      const ewalletRes = await request(app)
        .post('/api/bank-accounts')
        .set('Authorization', managerAuth)
        .send({ name: 'Vodafone Cash', accountType: 'EWallet', openingBalance: 300 });
      expect(ewalletRes.status).toBe(201);
    });
  });

  describe('T2, T4, T5, T7 (R2-R6, R12): Token lifecycle, auth isolation, noise filter, dedup, routing & zero PII logging', () => {
    it('manages SHA-256 hashed ingest token, rejects JWT routes, filters OTP, deduplicates, matches last4/rules, and never logs rawBody/token', async () => {
      const logSpy = jest.spyOn(logger, 'info');

      // Viewer cannot generate token -> 403
      const viewerGen = await request(app)
        .post('/api/sms-ingest/token')
        .set('Authorization', viewerAuth);
      expect(viewerGen.status).toBe(403);

      // Manager generates token
      const genRes = await request(app)
        .post('/api/sms-ingest/token')
        .set('Authorization', managerAuth);
      expect(genRes.status).toBe(201);
      const token = genRes.body.token;
      expect(token).toMatch(/^fs_sms_/);

      // Verify DB stores ONLY hash, not plaintext
      const dbUser = await User.findById(managerUser._id).select('+smsIngestTokenHash').lean();
      expect(dbUser.smsIngestTokenHash).toBeTruthy();
      expect(dbUser.smsIngestTokenHash).not.toBe(token);

      // Token cannot access normal JWT endpoints -> 401
      const jwtAttempt = await request(app)
        .get('/api/expenditures')
        .set('Authorization', `Bearer ${token}`)
        .set('X-SMS-Ingest-Token', token);
      expect(jwtAttempt.status).toBe(401);

      // Setup CreditCard (last4 = 1111) + CategorizationRule for Google One
      const card = await CreditCard.create({
        user: managerUser._id,
        name: 'NBE Titanium',
        bank: 'NBE',
        last4: '1111',
        limit: 50000,
        limitInPiastres: 5000000,
        billingCycleDay: 25,
      });
      await CategorizationRule.create({
        user: managerUser._id,
        name: 'Google Subscriptions',
        field: 'description',
        operator: 'contains',
        value: 'Google One',
        category: 'Subscriptions',
        priority: 10,
        isActive: true,
      });

      // Pure OTP -> ignored (200, 0 pending rows)
      const otpRes = await request(app)
        .post('/api/sms-ingest/receive')
        .set('X-SMS-Ingest-Token', token)
        .send({ source: 'sms', sender: 'NBE', body: 'كود التأكيد الخاص بك هو 482910' });
      expect(otpRes.status).toBe(200);
      expect(otpRes.body.status).toBe('ignored');
      expect(await PendingSmsTransaction.countDocuments({ user: managerUser._id })).toBe(0);

      // Valid NBE Credit Card SMS -> queued (201), matched to CreditCard + Subscriptions
      const smsBody =
        'تم خصم 179.99 جم من بطاقة الائتمان رقم 1111 عند Google One يوم 12-25 الساعة 20:26 المتاح 40682.35 جم';
      const ingest1 = await request(app)
        .post('/api/sms-ingest/receive')
        .set('X-SMS-Ingest-Token', token)
        .send({ source: 'sms', sender: 'NBE', body: smsBody, receivedAt: '2026-12-26T08:00:00Z' });
      expect(ingest1.status).toBe(201);
      expect(ingest1.body.status).toBe('queued');
      expect(ingest1.body.reviewUrl).toContain(`/expenditures/sms-inbox?review=${ingest1.body.id}`);

      // Duplicate within 2 min -> 200 duplicate: true, still 1 doc
      const ingest2 = await request(app)
        .post('/api/sms-ingest/receive')
        .set('X-SMS-Ingest-Token', token)
        .send({ source: 'sms', sender: 'NBE', body: smsBody, receivedAt: '2026-12-26T08:00:30Z' });
      expect(ingest2.status).toBe(200);
      expect(ingest2.body.duplicate).toBe(true);
      expect(ingest2.body.id).toBe(ingest1.body.id);

      const pendingList = await request(app)
        .get('/api/sms-ingest/pending?status=pending')
        .set('Authorization', managerAuth);
      expect(pendingList.status).toBe(200);
      expect(pendingList.body.items).toHaveLength(1);
      expect(pendingList.body.items[0].matchedTargetType).toBe('CreditCard');
      expect(pendingList.body.items[0].matchedCreditCardId._id).toBe(String(card._id));
      expect(pendingList.body.items[0].suggestedCategory).toBe('Subscriptions');

      // Verify zero rawBody or plaintext token appeared in any pino logger call (R12)
      const allLogged = JSON.stringify(logSpy.mock.calls);
      expect(allLogged).not.toContain(token);
      expect(allLogged).not.toContain('تم خصم 179.99');
      logSpy.mockRestore();

      // Revoke token -> subsequent receive returns 401
      const revokeRes = await request(app)
        .delete('/api/sms-ingest/token')
        .set('Authorization', managerAuth);
      expect(revokeRes.status).toBe(200);
      expect(revokeRes.body.enabled).toBe(false);

      const afterRevoke = await request(app)
        .post('/api/sms-ingest/receive')
        .set('X-SMS-Ingest-Token', token)
        .send({ source: 'sms', sender: 'NBE', body: smsBody });
      expect(afterRevoke.status).toBe(401);
    });
  });

  describe('T6 (R8, R9): Atomic Approval (CreditCard bridge & Bank transfer), rawBody scrubbing, Dismiss, IDOR & RBAC', () => {
    it('approves CreditCard SMS into Due CardTransaction + linked unsettled Expenditure (zero Bank deduction), approves ATM SMS as transfer, clears rawBody, blocks double-approve/IDOR/Viewer', async () => {
      const genRes = await request(app)
        .post('/api/sms-ingest/token')
        .set('Authorization', managerAuth);
      const token = genRes.body.token;

      const card = await CreditCard.create({
        user: managerUser._id,
        name: 'NBE Titanium',
        bank: 'NBE',
        last4: '1111',
        limit: 50000,
        limitInPiastres: 5000000,
        billingCycleDay: 25,
      });

      const bankAcc = await BankAccount.create({
        user: managerUser._id,
        name: 'NBE Main',
        accountType: 'Bank',
        legacyBucket: 'bank',
        last4: '3333',
        currentBalance: 10000,
        currentBalanceInPiastres: 1000000,
        isDefault: true,
      });
      const cashAcc = await BankAccount.create({
        user: managerUser._id,
        name: 'Cash Wallet',
        accountType: 'Cash',
        legacyBucket: 'cash',
        last4: '',
        currentBalance: 500,
        currentBalanceInPiastres: 50000,
        isDefault: true,
      });

      // 1. Ingest NBE Credit Card SMS
      const ccIngest = await request(app)
        .post('/api/sms-ingest/receive')
        .set('X-SMS-Ingest-Token', token)
        .send({
          source: 'sms',
          sender: 'NBE',
          body: 'تم خصم 179.99 جم من بطاقة الائتمان رقم 1111 عند Google One يوم 12-25 الساعة 20:26 المتاح 40682.35 جم',
          receivedAt: '2026-12-26T08:00:00Z',
        });
      const ccPendingId = ccIngest.body.id;

      // Cross-tenant IDOR -> 404
      const idorRes = await request(app)
        .post(`/api/sms-ingest/pending/${ccPendingId}/approve`)
        .set('Authorization', otherAuth)
        .send({
          targetType: 'CreditCard',
          creditCardId: String(card._id),
          amount: 179.99,
          date: '2026-12-25',
          description: 'Google One',
          category: 'Subscriptions',
          createExpenditure: true,
        });
      expect(idorRes.status).toBe(404);

      // Viewer role -> 403
      const viewerApprove = await request(app)
        .post(`/api/sms-ingest/pending/${ccPendingId}/approve`)
        .set('Authorization', viewerAuth)
        .send({
          targetType: 'CreditCard',
          creditCardId: String(card._id),
          amount: 179.99,
          date: '2026-12-25',
          description: 'Google One',
          category: 'Subscriptions',
          createExpenditure: true,
        });
      expect(viewerApprove.status).toBe(403);

      // Manager approves CreditCard SMS -> creates Due CardTransaction + linked unsettled Expenditure (0 Bank deduction)
      const approveCc = await request(app)
        .post(`/api/sms-ingest/pending/${ccPendingId}/approve`)
        .set('Authorization', managerAuth)
        .send({
          targetType: 'CreditCard',
          creditCardId: String(card._id),
          amount: 179.99,
          date: '2026-12-25',
          description: 'Google One',
          category: 'Subscriptions',
          createExpenditure: true,
        });
      expect(approveCc.status).toBe(200);
      expect(approveCc.body.pending.status).toBe('approved');
      expect(approveCc.body.pending.rawBody).toBeNull();

      const cardTxs = await CardTransaction.find({ user: managerUser._id, card: card._id, deletedAt: null }).lean();
      expect(cardTxs).toHaveLength(1);
      expect(cardTxs[0].amountInPiastres).toBe(17999);
      expect(cardTxs[0].status).toBe('Due');

      const linkedExp = await Expenditure.findOne({ _id: cardTxs[0].linkedExpenditureId }).lean();
      expect(linkedExp).not.toBeNull();
      expect(linkedExp.paymentMethod).toBe('Credit Card');
      expect(linkedExp.paidWithCreditCard).toBe(true);
      expect(linkedExp.settledFromBank).toBe(false);

      // Bank account balance untouched by Credit Card purchase
      const bankAfterCc = await BankAccount.findById(bankAcc._id).lean();
      expect(bankAfterCc.currentBalanceInPiastres).toBe(1000000);

      // Double approve -> 409 Conflict
      const doubleApprove = await request(app)
        .post(`/api/sms-ingest/pending/${ccPendingId}/approve`)
        .set('Authorization', managerAuth)
        .send({
          targetType: 'CreditCard',
          creditCardId: String(card._id),
          amount: 179.99,
          date: '2026-12-25',
          description: 'Google One',
          category: 'Subscriptions',
          createExpenditure: true,
        });
      expect(doubleApprove.status).toBe(409);

      // 2. Ingest NBE Debit ATM SMS & approve as Bank -> Cash transfer (na)
      const atmIngest = await request(app)
        .post('/api/sms-ingest/receive')
        .set('X-SMS-Ingest-Token', token)
        .send({
          source: 'sms',
          sender: 'NBE',
          body: 'تم خصم 1000 EGP من بطاقة الخصم المباشر رقم3333 عندBDC BACOUS              A يوم25/12/26 الساعة11:46 المتاح206401.08EGP',
          receivedAt: '2026-12-26T08:05:00Z',
        });
      const atmApprove = await request(app)
        .post(`/api/sms-ingest/pending/${atmIngest.body.id}/approve`)
        .set('Authorization', managerAuth)
        .send({
          targetType: 'Expenditure',
          transactionType: 'na',
          bankAccountId: String(bankAcc._id),
          toBankAccountId: String(cashAcc._id),
          amount: 1000,
          date: '2026-12-25',
          description: 'ATM Withdrawal',
          category: 'Transfer',
        });
      expect(atmApprove.status).toBe(200);
      expect(atmApprove.body.pending.rawBody).toBeNull();

      const [bankAfterAtm, cashAfterAtm] = await Promise.all([
        BankAccount.findById(bankAcc._id).lean(),
        BankAccount.findById(cashAcc._id).lean(),
      ]);
      expect(bankAfterAtm.currentBalanceInPiastres).toBe(900000);
      expect(cashAfterAtm.currentBalanceInPiastres).toBe(150000);

      // 3. Dismiss clears rawBody
      const dismissIngest = await request(app)
        .post('/api/sms-ingest/receive')
        .set('X-SMS-Ingest-Token', token)
        .send({
          source: 'notification',
          appName: 'Telda',
          body: 'Telda: You spent EGP 50 at Coffee Shop.',
          receivedAt: '2026-12-26T08:10:00Z',
        });
      const dismissRes = await request(app)
        .post(`/api/sms-ingest/pending/${dismissIngest.body.id}/dismiss`)
        .set('Authorization', managerAuth);
      expect(dismissRes.status).toBe(200);
      expect(dismissRes.body.pending.status).toBe('dismissed');
      expect(dismissRes.body.pending.rawBody).toBeNull();
      expect(dismissRes.body.pending.expiresAt).toBeNull();
      expect(approveCc.body.pending.expiresAt).toBeNull();
      expect(atmApprove.body.pending.expiresAt).toBeNull();

      // 4. Approved & Dismissed history lists return permanently retained records
      const [approvedList, dismissedList] = await Promise.all([
        request(app)
          .get('/api/sms-ingest/pending?status=approved&limit=50')
          .set('Authorization', managerAuth),
        request(app)
          .get('/api/sms-ingest/pending?status=dismissed&limit=50')
          .set('Authorization', managerAuth),
      ]);
      expect(approvedList.status).toBe(200);
      expect(approvedList.body.items).toHaveLength(2);
      expect(approvedList.body.items.every((i) => i.status === 'approved')).toBe(true);
      expect(dismissedList.status).toBe(200);
      expect(dismissedList.body.items).toHaveLength(1);
      expect(dismissedList.body.items[0].status).toBe('dismissed');

      // 5. Ride-hailing notification (Careem/Uber/inDrive) auto-sets category = 'Transportation' and matches Cash account
      const rideIngest = await request(app)
        .post('/api/sms-ingest/receive')
        .set('X-SMS-Ingest-Token', token)
        .send({
          source: 'notification',
          appName: 'Careem',
          body: 'Thanks for riding with Careem! Your trip total is EGP 145.50 paid by Cash.',
          receivedAt: '2026-12-31T20:00:00Z',
        });
      expect(rideIngest.status).toBe(201);
      const ridePending = await request(app)
        .get('/api/sms-ingest/pending?status=pending&limit=10')
        .set('Authorization', managerAuth);
      const rideItem = ridePending.body.items.find((i) => String(i._id) === String(rideIngest.body.id));
      expect(rideItem).toBeDefined();
      expect(rideItem.suggestedCategory).toBe('Transportation');
      expect(rideItem.matchedTargetType).toBe('BankAccount');
      expect(String(rideItem.matchedBankAccountId?._id)).toBe(String(cashAcc._id));
    });
  });
});
