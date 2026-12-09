// backend/tests/unit/a2_3aCoreCalculations.test.js
const { applyCorporateActions } = require('../../utils/corporateActionEngine');
const { calculateCostBasis } = require('../../utils/costBasisEngine');
const { calculatePreview } = require('../../utils/salaryCalculator');
const { calculateTax } = require('../../utils/taxCalculator');
const { calculateInsurance } = require('../../utils/insuranceCalculator');
const { toPiastres, fromPiastres } = require('../../utils/currencyUtils');
const { calculateAccruedInterest } = require('../../utils/interestAccrual');
const { calculateInstallmentSchedule } = require('../../utils/installmentAmortization');
const { getStatementPeriod, getStatementCycles } = require('../../utils/statementCycle');
const { calculateSignedDeltas } = require('../../utils/ledgerHelpers');
const { calculateMinimumOnly, calculateSnowball } = require('../../utils/debtPayoffCalculator');
const { validateNewTransaction, computeRunningBalance } = require('../../services/lendingService');
const { createSchema, updateSchema } = require('../../validationSchemas/expenditureSchemas');

describe('Phase A2-3a: Core Financial Calculation & Utility Regression Suite', () => {
  describe('AUD2-FUNC-001: No double-application of stock splits', () => {
    it('applies a 2:1 wizard split (CorporateAction + audit Split trade) exactly once, never ratio^2', () => {
      const rawTrades = [
        {
          _id: 't1',
          date: new Date('2025-01-10T00:00:00.000Z'),
          broker: 'Thndr',
          stockCode: 'COMI.CA',
          type: 'Buy',
          shares: 100,
          price: 80,
          totalValue: 8000,
          fees: 0,
        },
        // Historical wizard audit Split trade WITHOUT appliedDynamically flag
        {
          _id: 't2',
          date: new Date('2025-03-01T00:00:00.000Z'),
          broker: 'Thndr',
          stockCode: 'COMI.CA',
          type: 'Split',
          shares: 0,
          price: 0,
          totalValue: 0,
          splitRatio: 2,
        },
      ];

      const corporateActions = [
        {
          stockCode: 'COMI.CA',
          broker: 'Thndr',
          type: 'split',
          ratio: 2,
          effectiveDate: new Date('2025-03-01T00:00:00.000Z'),
          appliedDynamically: true,
        },
      ];

      const adjusted = applyCorporateActions(rawTrades, corporateActions);
      const cost = calculateCostBasis(adjusted, 'average');

      expect(cost.currentShares).toBe(200);
      expect(cost.averageBuyPrice).toBeCloseTo(40, 2);
      expect(cost.remainingCostBasis).toBeCloseTo(8000, 2);
    });

    it('still applies a standalone legacy Split trade once when no dynamic CorporateAction exists', () => {
      const rawTrades = [
        {
          _id: 't1',
          date: new Date('2025-01-10T00:00:00.000Z'),
          broker: 'Thndr',
          stockCode: 'COMI.CA',
          type: 'Buy',
          shares: 100,
          price: 90,
          totalValue: 9000,
          fees: 0,
        },
        {
          _id: 't2',
          date: new Date('2025-03-01T00:00:00.000Z'),
          broker: 'Thndr',
          stockCode: 'COMI.CA',
          type: 'Split',
          shares: 0,
          price: 0,
          totalValue: 0,
          splitRatio: 3,
        },
      ];

      const adjusted = applyCorporateActions(rawTrades, []);
      const cost = calculateCostBasis(adjusted, 'average');

      expect(cost.currentShares).toBe(300);
      expect(cost.averageBuyPrice).toBeCloseTo(30, 2);
      expect(cost.remainingCostBasis).toBeCloseTo(9000, 2);
    });
  });

  describe('AUD2-FUNC-010: Cost basis average method remainingCostBasis', () => {
    it('handles zero-cost bonus shares and full-exit/re-entry cycles accurately under average method', () => {
      const trades = [
        // Cycle 1: buy 100 @ 10 = 1000, sell all 100 @ 15
        { _id: '1', date: '2025-01-01', type: 'Buy', shares: 100, price: 10, totalValue: 1000, fees: 0 },
        { _id: '2', date: '2025-02-01', type: 'Sell', shares: 100, price: 15, totalValue: 1500, fees: 0 },
        // Cycle 2: re-enter 50 @ 20 = 1000 + 50 zero-cost bonus shares
        { _id: '3', date: '2025-03-01', type: 'Buy', shares: 50, price: 20, totalValue: 1000, fees: 0 },
        { _id: '4', date: '2025-04-01', type: 'Dividend', shares: 50, price: 0, totalValue: 0, fees: 0 },
      ];

      const cost = calculateCostBasis(trades, 'average');
      expect(cost.currentShares).toBe(100);
      // Remaining cost basis is strictly Cycle 2's 1000 EGP (not inflated by Cycle 1 or dividend shares)
      expect(cost.remainingCostBasis).toBeCloseTo(1000, 2);
    });
  });

  describe('AUD2-FUNC-003: Non-taxable salary components excluded from income tax', () => {
    const brackets = [
      { level: 1, from: 0, to: 40000, rate: 0 },
      { level: 2, from: 40000, to: 55000, rate: 10 },
      { level: 3, from: 55000, to: 70000, rate: 15 },
      { level: 4, from: 70000, to: 200000, rate: 20 },
    ];

    it('exempts isTaxable: false allowances from income tax while keeping Martyrs Fund on full gross', () => {
      const components = [
        { name: 'Basic', category: 'salary', type: 'fixed', value: 10000, isTaxable: true, isInsurable: false },
        { name: 'Transport Allowance', category: 'allowance', type: 'fixed', value: 5000, isTaxable: false, isInsurable: false },
      ];

      const result = calculatePreview(
        components,
        { brackets, personalExemption: 20000 },
        { employeeShare: 11, employerShare: 18.75, minInsurableIncome: 2000, maxInsurableIncome: 12600 },
        { includeInsurance: false, includeTax: true, includeMartyrsFund: true }
      );

      const expectedTaxOnly = calculateTax(10000, brackets, 20000, {
        grossSalary: 15000,
        taxableIncome: 10000,
        taxModel: 'progressive',
        annualInsuranceContribution: 0,
      });

      expect(result.grossSalary).toBe(15000);
      expect(result.taxableIncome).toBe(10000);
      expect(result.expectedTax).toBe(expectedTaxOnly.monthlyTax);
      // 0.05% of 15000 = 7.50 EGP (full gross, not just 10000)
      expect(result.martyrsFund).toBe(7.5);
    });
  });

  describe('AUD2-FUNC-021: Insurance calculator null/empty share rates fallback to defaults', () => {
    it('falls back to 11% / 18.75% when share rates are null or empty string, while preserving explicit 0', () => {
      const withNull = calculateInsurance(5000, { employeeShare: null, employerShare: '' });
      expect(withNull.employeeShareRate).toBe(11);
      expect(withNull.employerShareRate).toBe(18.75);
      expect(withNull.employeeContribution).toBe(550);

      const withExplicitZero = calculateInsurance(5000, { employeeShare: 0, employerShare: 0 });
      expect(withExplicitZero.employeeShareRate).toBe(0);
      expect(withExplicitZero.employeeContribution).toBe(0);
    });
  });

  describe('AUD2-FUNC-020: Currency utils rounding and Infinity guard', () => {
    it('rounds 1.005, -1.005, and large .005 values accurately and returns 0 for Infinity/-Infinity', () => {
      expect(toPiastres(1.005)).toBe(101);
      expect(toPiastres(-1.005)).toBe(-101);
      expect(toPiastres(100000.005)).toBe(10000001);
      expect(toPiastres(Infinity)).toBe(0);
      expect(toPiastres(-Infinity)).toBe(0);
      expect(Object.is(toPiastres(-0), 0)).toBe(true);
      expect(fromPiastres(Infinity)).toBe(0);
      expect(fromPiastres(-Infinity)).toBe(0);
    });
  });

  describe('AUD2-FUNC-016: Certificate accrual capped at maturityDate', () => {
    it('does not accrue interest past maturityDate', () => {
      const cert = {
        amount: 100000,
        interest: 18,
        status: 'active',
        startDate: new Date('2025-01-01T00:00:00.000Z'),
        maturityDate: new Date('2025-01-31T00:00:00.000Z'),
      };

      const atMaturity = calculateAccruedInterest(cert, new Date('2025-01-31T00:00:00.000Z'));
      const wayAfterMaturity = calculateAccruedInterest(cert, new Date('2026-06-01T00:00:00.000Z'));

      expect(wayAfterMaturity.daysElapsed).toBe(30);
      expect(wayAfterMaturity.accruedInterestInPiastres).toBe(atMaturity.accruedInterestInPiastres);
    });
  });

  describe('AUD2-FUNC-013: Installment amortization cumulative monthsPaid & UTC clamping', () => {
    it('reports 3/3 monthsPaid when 100.01 over 3 months is fully paid and clamps Nov 30 + 3m -> Feb 28 UTC', () => {
      const fullPaid = calculateInstallmentSchedule({
        amountInPiastres: 10001,
        paidAmountInPiastres: 10001,
        date: new Date('2024-11-30T12:00:00.000Z'),
        installmentDetails: { months: 3 },
      });
      expect(fullPaid.monthsPaid).toBe(3);
      expect(fullPaid.remainingMonths).toBe(0);

      const partial = calculateInstallmentSchedule({
        amountInPiastres: 10001,
        paidAmountInPiastres: 3335, // Month 1 (3335 piastres) satisfied
        date: new Date('2024-11-30T12:00:00.000Z'),
        installmentDetails: { months: 3 },
      });
      expect(partial.monthsPaid).toBe(1);
      expect(partial.projectedCompletionDate.toISOString().slice(0, 10)).toBe('2025-02-28');
    });
  });

  describe('AUD2-FUNC-023: Statement cycle UTC clamping on March 31', () => {
    it('does not skip February when generating past statement cycles as of March 31', () => {
      const card = { statementCloseDay: 25, paymentDueDay: 15 };
      const cycles = getStatementCycles(card, {
        months: 3,
        asOfDate: new Date('2025-03-31T12:00:00.000Z'),
      });

      expect(cycles).toHaveLength(3);
      const closeMonths = cycles.map((c) => c.closeDate.toISOString().slice(0, 7));
      expect(closeMonths).toEqual(['2025-04', '2025-03', '2025-02']);

      const p = getStatementPeriod(card, new Date('2025-02-10T12:00:00.000Z'));
      expect(p.closeDate.toISOString()).toBe('2025-02-25T23:59:59.999Z');
    });
  });

  describe('AUD2-FUNC-022: Self-transfer rejection in ledgerHelpers and Zod schemas', () => {
    it('returns empty deltas for self-transfer in calculateSignedDeltas', () => {
      const deltas = calculateSignedDeltas({
        transactionType: 'na',
        transactionValue: 500,
        fromAccount: 'Bank',
        toAccount: 'bank',
      });
      expect(deltas).toEqual([]);
    });

    it('rejects self-transfers in createSchema and updateSchema', () => {
      const createRes = createSchema.safeParse({
        date: '2026-05-01',
        transactionValue: 500,
        transactionType: 'na',
        fromAccount: 'Bank',
        toAccount: 'bank',
      });
      expect(createRes.success).toBe(false);

      const updateRes = updateSchema.safeParse({
        fromAccount: 'Cash',
        toAccount: 'CASH',
      });
      expect(updateRes.success).toBe(false);
    });
  });

  describe('AUD2-FUNC-024: Debt payoff unpayable flag when payment < monthly interest', () => {
    it('sets unpayable: true and projectedPayoffDate: null when minimum payment cannot cover interest', () => {
      const cards = [
        {
          cardId: 'c1',
          name: 'High APR Card',
          balanceInPiastres: 1000000, // 10,000 EGP
          minimumPaymentInPiastres: 10000, // 100 EGP/mo
          apr: 36, // 3% / mo = 300 EGP/mo interest
        },
      ];

      const minOnly = calculateMinimumOnly(cards);
      expect(minOnly.unpayable).toBe(true);
      expect(minOnly.remainingBalanceInPiastres).toBeGreaterThan(0);
      expect(minOnly.projectedPayoffDate).toBeNull();

      const snowball = calculateSnowball(cards, 10000);
      expect(snowball.unpayable).toBe(true);
      expect(snowball.projectedPayoffDate).toBeNull();
    });
  });

  describe('AUD2-FUNC-025: Lending chronological running-balance check with same-day tie-breaking', () => {
    it('rejects backdated repayment before borrow date', () => {
      const loan = {
        balanceInPiastres: 100000,
        transactions: [
          { _id: 'tx1', type: 'borrow', amountInPiastres: 100000, date: new Date('2026-05-10T12:00:00.000Z') },
        ],
      };

      expect(() =>
        validateNewTransaction(loan, {
          type: 'repay',
          amountInPiastres: 50000,
          date: new Date('2026-05-05T12:00:00.000Z'),
        })
      ).toThrow(/precedes sufficient borrowed balance/i);
    });

    it('allows same-day borrow + repayment without false-positive negative balance', () => {
      const loan = {
        balanceInPiastres: 100000,
        transactions: [
          {
            _id: 'tx1',
            type: 'borrow',
            amountInPiastres: 100000,
            date: new Date('2026-05-10T12:00:00.000Z'),
            createdAt: new Date('2026-05-10T12:00:00.000Z'),
          },
        ],
      };

      expect(() =>
        validateNewTransaction(loan, {
          type: 'repay',
          amountInPiastres: 40000,
          date: new Date('2026-05-10T00:00:00.000Z'), // earlier clock time on same UTC day
        })
      ).not.toThrow();

      const rows = computeRunningBalance([
        ...loan.transactions,
        { type: 'repay', amountInPiastres: 40000, date: new Date('2026-05-10T00:00:00.000Z') },
      ]);
      expect(rows[0].type).toBe('borrow');
      expect(rows[0].runningBalanceInPiastres).toBe(100000);
      expect(rows[1].type).toBe('repay');
      expect(rows[1].runningBalanceInPiastres).toBe(60000);
    });
  });
});
