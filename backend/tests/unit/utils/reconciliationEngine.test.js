// backend/tests/unit/utils/reconciliationEngine.test.js
jest.mock('../../../models/CardTransaction', () => ({
  find: jest.fn(),
}));
jest.mock('../../../models/CardPayment', () => ({
  find: jest.fn(),
}));

const CardTransaction = require('../../../models/CardTransaction');
const CardPayment = require('../../../models/CardPayment');
const { reconcileCycle } = require('../../../utils/reconciliationEngine');

const mockQuery = (result, withSort = true) => {
  if (withSort) {
    return {
      sort: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(result),
      }),
    };
  }
  return {
    lean: jest.fn().mockResolvedValue(result),
  };
};

describe('Phase A2-6b [AUD2-QA-004]: reconciliationEngine Unit Tests', () => {
  const card = { _id: 'card-1', name: 'CIB Titanium' };
  const userId = 'user-1';
  const cycleStart = '2026-06-01T00:00:00.000Z';
  const cycleEnd = '2026-06-30T23:59:59.999Z';

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('reconciles previous carryover, cycle purchases, refunds, installments, and payments in exact integer piastres', async () => {
    CardTransaction.find.mockReturnValue(
      mockQuery([
        // Previous cycle purchase: 1000 EGP
        {
          _id: 'tx-prev',
          date: new Date('2026-05-15T12:00:00.000Z'),
          description: 'May Purchase',
          type: 'Purchase',
          amount: 1000,
          amountInPiastres: 100000,
          category: 'Shopping',
        },
        // Cycle purchase: 500 EGP
        {
          _id: 'tx-curr',
          date: new Date('2026-06-10T12:00:00.000Z'),
          description: 'June Purchase',
          type: 'Purchase',
          amount: 500,
          amountInPiastres: 50000,
          category: 'Groceries',
        },
        // Cycle refund: -150 EGP
        {
          _id: 'tx-refund',
          date: new Date('2026-06-12T12:00:00.000Z'),
          description: 'Partial Refund',
          type: 'Refund',
          amount: 150,
          amountInPiastres: 15000,
          category: 'Groceries',
        },
        // 3-month 0% installment started in May (300 EGP total => 100 May prev, 100 June cycle)
        {
          _id: 'tx-inst',
          date: new Date('2026-05-20T12:00:00.000Z'),
          description: 'Phone Installment',
          type: 'Installment',
          amount: 300,
          amountInPiastres: 30000,
          category: 'Electronics',
          installmentDetails: {
            months: 3,
            interestRate: 0,
            monthlyPrincipal: 100,
            interest: 0,
          },
        },
      ])
    );

    // prevPayments = 400 EGP, cyclePayments = 250 EGP
    CardPayment.find
      .mockReturnValueOnce(
        mockQuery([{ _id: 'pay-prev', date: new Date('2026-05-25T12:00:00.000Z'), amount: 400, amountInPiastres: 40000 }], false)
      )
      .mockReturnValueOnce(
        mockQuery(
          [{ _id: 'pay-curr', date: new Date('2026-06-18T12:00:00.000Z'), amount: 250, amountInPiastres: 25000, paymentSource: 'Bank' }],
          true
        )
      );

    // Opening = (1000 + 100) - 400 = 700
    // Cycle charges = 500 - 150 + 100 = 450
    // Expected = 700 + 450 - 250 = 900
    const res = await reconcileCycle(card, cycleStart, cycleEnd, 900, userId);

    expect(res.openingBalance).toBe(700);
    expect(res.totalTransactions).toBe(450);
    expect(res.totalPayments).toBe(250);
    expect(res.expectedBalance).toBe(900);
    expect(res.discrepancy).toBe(0);
    expect(res.isReconciled).toBe(true);
    expect(res.analysis).toMatch(/perfectly reconciled/i);
    expect(res.transactionCount).toBe(3);
    expect(res.paymentCount).toBe(1);
  });

  test('reports positive discrepancy when actual statement balance exceeds expected balance', async () => {
    CardTransaction.find.mockReturnValue(mockQuery([]));
    CardPayment.find
      .mockReturnValueOnce(mockQuery([], false))
      .mockReturnValueOnce(mockQuery([], true));

    const res = await reconcileCycle(card, cycleStart, cycleEnd, 125.5, userId);

    expect(res.isReconciled).toBe(false);
    expect(res.discrepancy).toBe(125.5);
    expect(res.discrepancyInPiastres).toBe(12550);
    expect(res.analysis).toMatch(/higher by 125\.50 EGP/);
  });

  test('reports negative discrepancy when actual statement balance is lower than expected balance', async () => {
    CardTransaction.find.mockReturnValue(
      mockQuery([
        {
          _id: 'tx-1',
          date: new Date('2026-06-05T12:00:00.000Z'),
          description: 'Dinner',
          type: 'Purchase',
          amount: 200,
        },
      ])
    );
    CardPayment.find
      .mockReturnValueOnce(mockQuery([], false))
      .mockReturnValueOnce(mockQuery([], true));

    const res = await reconcileCycle(card, cycleStart, cycleEnd, 150, userId);

    expect(res.isReconciled).toBe(false);
    expect(res.discrepancy).toBe(-50);
    expect(res.analysis).toMatch(/lower by 50\.00 EGP/);
  });
});
