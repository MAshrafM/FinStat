// backend/tests/integration/softDeleteHardening.test.js
const request = require('supertest');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const app = require('../../server');
const testDbReplSet = require('../helpers/testDbReplSet');
const User = require('../../models/User');
const SocialInsurance = require('../../models/SocialInsurance');
const Expenditure = require('../../models/Expenditure');
const CreditCard = require('../../models/CreditCard');
const DebtPayoffPlan = require('../../models/DebtPayoffPlan');
const Person = require('../../models/Person');
const Loan = require('../../models/Loan');
const SalaryProfile = require('../../models/SalaryProfile');
const Paycheck = require('../../models/Paycheck');
const { createExpenditureFromCardTransaction } = require('../../utils/cardPaymentBridge');
const { simulateSalaryScenario } = require('../../services/taxSimulationService');
const payrollService = require('../../services/payrollService');
const { buildEjsonBackup } = require('../../utils/backupExporter');
const { generateAccessToken } = require('../../utils/tokenUtils');

jest.setTimeout(30000);

describe('Phase A2-1c Soft-Delete Systemic Hardening Integration Suite [AUD2-DB-005]', () => {
  const originalFlag = process.env.ENABLE_SOFT_DELETE_HOOKS;
  let adminUser;
  let managerUser;
  let adminToken;
  let managerToken;

  beforeAll(async () => {
    await testDbReplSet.connect();
    await User.deleteMany({ username: { $in: ['a21c_admin', 'a21c_manager'] } });

    const hashedPassword = await bcrypt.hash('Password123!', 10);
    adminUser = await User.create({
      username: 'a21c_admin',
      password: hashedPassword,
      role: 'admin',
    });
    managerUser = await User.create({
      username: 'a21c_manager',
      password: hashedPassword,
      role: 'manager',
    });
    adminToken = generateAccessToken(adminUser);
    managerToken = generateAccessToken(managerUser);
  });

  afterAll(async () => {
    if (originalFlag === undefined) {
      delete process.env.ENABLE_SOFT_DELETE_HOOKS;
    } else {
      process.env.ENABLE_SOFT_DELETE_HOOKS = originalFlag;
    }

    const userIds = [adminUser._id, managerUser._id];
    await Promise.all([
      SocialInsurance.deleteMany({ $or: [{ user: { $in: userIds } }, { year: 2099 }] }),
      Expenditure.deleteMany({ user: { $in: userIds } }),
      DebtPayoffPlan.deleteMany({ user: { $in: userIds } }),
      CreditCard.deleteMany({ user: { $in: userIds } }),
      Loan.deleteMany({ user: { $in: userIds } }),
      Person.deleteMany({ user: { $in: userIds } }),
      Paycheck.deleteMany({ user: { $in: userIds } }),
      SalaryProfile.deleteMany({ user: { $in: userIds } }),
      User.deleteMany({ _id: { $in: userIds } }),
    ]);
    await testDbReplSet.closeDatabase();
  });

  describe('1. Explicit Leak Sites Exclude Soft-Deleted Docs Even When Flag Is Off', () => {
    let softDeletedGlobalSi;

    beforeAll(async () => {
      await SocialInsurance.deleteMany({ year: 2099 });
      softDeletedGlobalSi = await SocialInsurance.create({
        year: 2099,
        country: 'Egypt',
        user: null,
        isActive: true,
        employeeShare: 55,
        employerShare: 55,
        minInsurableIncome: 1000,
        maxInsurableIncome: 50000,
        deletedAt: new Date(),
      });
    });

    afterAll(async () => {
      await SocialInsurance.deleteMany({ year: 2099 });
    });

    it('excludes soft-deleted SocialInsurance from admin, taxSimulationService, and payrollService with hooks disabled', async () => {
      process.env.ENABLE_SOFT_DELETE_HOOKS = 'false';

      const adminList = await request(app)
        .get('/api/admin/social-insurance')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(adminList.statusCode).toBe(200);
      expect(
        adminList.body.socialInsuranceConfigs.some((c) => c._id === softDeletedGlobalSi._id.toString())
      ).toBe(false);

      const simResult = await simulateSalaryScenario({ grossSalary: 10000, year: 2099 });
      // Must NOT pick up the soft-deleted 55% employeeShare config
      expect(simResult.deductions.socialInsurance.employeeRate).not.toBe(55);

      const insConfig = await payrollService.resolveInsuranceConfig(2099);
      expect(insConfig.employeeShare).not.toBe(55);
    });

    it('cardPaymentBridge ignores soft-deleted linkedExpenditureId instead of returning stale deleted expenditure', async () => {
      process.env.ENABLE_SOFT_DELETE_HOOKS = 'false';

      const deletedExp = await Expenditure.create({
        user: managerUser._id,
        date: new Date('2026-02-01T12:00:00.000Z'),
        transactionValue: 500,
        transactionType: 'W',
        paymentMethod: 'Bank',
        description: 'Soft-deleted linked expenditure',
        deletedAt: new Date(),
      });

      const card = { _id: new mongoose.Types.ObjectId(), name: 'Visa', bank: 'CIB' };
      const tx = {
        _id: new mongoose.Types.ObjectId(),
        amount: 500,
        amountInPiastres: 50000,
        date: new Date('2026-02-01T12:00:00.000Z'),
        description: 'Replacement expenditure',
        linkedExpenditureId: deletedExp._id,
        save: jest.fn().mockResolvedValue(true),
      };

      const createdExp = await createExpenditureFromCardTransaction(tx, card, managerUser._id);
      expect(createdExp).not.toBeNull();
      expect(createdExp._id.toString()).not.toBe(deletedExp._id.toString());
    });
  });

  describe('2. Historical .populate(), Upsert-Revive & Backup Integrity With ENABLE_SOFT_DELETE_HOOKS=true', () => {
    beforeEach(() => {
      process.env.ENABLE_SOFT_DELETE_HOOKS = 'true';
    });

    it('preserves soft-deleted Person, CreditCard, and SalaryProfile inside historical .populate() queries', async () => {
      const deletedPerson = await Person.create({
        user: managerUser._id,
        name: 'Historical Debtor',
        deletedAt: new Date(),
      });
      const loan = await Loan.create({
        user: managerUser._id,
        person: deletedPerson._id,
        direction: 'lent',
        transactions: [{ type: 'borrow', amount: 1000, amountInPiastres: 100000, date: new Date() }],
      });

      const loanRes = await request(app)
        .get(`/api/lending/loans/${loan._id}`)
        .set('Authorization', `Bearer ${managerToken}`);
      expect(loanRes.statusCode).toBe(200);
      expect(loanRes.body.data.person).not.toBeNull();
      expect(loanRes.body.data.person.name).toBe('Historical Debtor');

      const deletedCard = await CreditCard.create({
        user: managerUser._id,
        name: 'Archived Platinum',
        bank: 'CIB',
        billingCycleDay: 15,
        limit: 50000,
        limitInPiastres: 5000000,
        deletedAt: new Date(),
      });
      await DebtPayoffPlan.create({
        user: managerUser._id,
        name: 'Historical Plan',
        strategy: 'avalanche',
        monthlyBudget: 5000,
        monthlyBudgetInPiastres: 500000,
        cards: [{
          cardId: deletedCard._id,
          balance: 2000,
          balanceInPiastres: 200000,
          apr: 24,
          minPayment: 200,
          minimumPaymentInPiastres: 20000,
        }],
      });

      const plansRes = await request(app)
        .get('/api/debt-payoff/plans')
        .set('Authorization', `Bearer ${managerToken}`);
      expect(plansRes.statusCode).toBe(200);
      expect(plansRes.body[0].cards[0].cardId).not.toBeNull();
      expect(plansRes.body[0].cards[0].cardId.name).toBe('Archived Platinum');

      const deletedProfile = await SalaryProfile.create({
        user: managerUser._id,
        name: 'Archived Profile 2025',
        baseSalary: 15000,
        deletedAt: new Date(),
      });
      const paycheck = await Paycheck.create({
        user: managerUser._id,
        salaryProfile: deletedProfile._id,
        period: '2026-03',
        payDate: new Date('2026-03-25T12:00:00.000Z'),
        grossSalary: 15000,
        netPay: 13000,
      });

      const fetchedPaycheck = await payrollService.getPaycheckById({
        userId: managerUser._id,
        id: paycheck._id,
      });
      expect(fetchedPaycheck.salaryProfile).not.toBeNull();
      expect(fetchedPaycheck.salaryProfile.name).toBe('Archived Profile 2025');
    });

    it('revives a soft-deleted user SocialInsurance record via POST upsert without duplicating', async () => {
      const deletedSi = await SocialInsurance.create({
        user: managerUser._id,
        year: 2027,
        registeredIncome: 4000,
        registeredIncomeInPiastres: 400000,
        deletedAt: new Date(),
      });

      const upsertRes = await request(app)
        .post('/api/social-insurance')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ year: 2027, registeredIncome: 6500 });

      expect(upsertRes.statusCode).toBe(200);
      expect(upsertRes.body._id).toBe(deletedSi._id.toString());
      expect(upsertRes.body.deletedAt).toBeNull();
      expect(upsertRes.body.registeredIncome).toBe(6500);
    });

    it('preserves soft-deleted records inside backupExporter.buildEjsonBackup()', async () => {
      const softExp = await Expenditure.create({
        user: managerUser._id,
        date: new Date('2026-02-10T12:00:00.000Z'),
        transactionValue: 777,
        transactionType: 'W',
        paymentMethod: 'Cash',
        description: 'Preserved In Backup',
        deletedAt: new Date(),
      });

      const buf = await buildEjsonBackup(managerUser._id.toString());
      expect(buf.toString('utf-8')).toContain(softExp._id.toString());
    });
  });
});
