// frontend/src/pages/expenditure/__tests__/SmsInboxPage.test.js
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { axe, toHaveNoViolations } from 'jest-axe';
import SmsInboxPage from '../SmsInboxPage';
import smsIngestService from '../../../services/smsIngestService';
import bankAccountService from '../../../services/bankAccountService';
import { getCards } from '../../../services/creditCardService';

expect.extend(toHaveNoViolations);

jest.mock('../../../services/smsIngestService');
jest.mock('../../../services/bankAccountService');
jest.mock('../../../services/creditCardService');
jest.mock('../../../context/AuthContext', () => ({
  useAuth: () => ({ canModify: true }),
}));
jest.mock('../../../context/ToastContext', () => ({
  useToast: () => ({ addToast: jest.fn() }),
}));

const SAMPLE_PENDING = {
  _id: '676000000000000000000001',
  status: 'pending',
  source: 'sms',
  sender: 'NBE',
  matchedTargetType: 'CreditCard',
  matchedCreditCardId: { _id: '676000000000000000000010', name: 'NBE Titanium', bank: 'NBE', last4: '1111' },
  suggestedCategory: 'Subscriptions',
  parsed: {
    provider: 'nbe',
    direction: 'debit',
    amount: 179.99,
    amountInPiastres: 17999,
    currency: 'EGP',
    serviceFeeInPiastres: 0,
    last4: '1111',
    merchant: 'Google One',
    transactionDate: '2026-12-25T20:26:00.000Z',
    availableBalance: 40682.35,
    accountTypeHint: 'CreditCard',
  },
};

describe('SmsInboxPage & SmsQuickLogModal (T8: R7, R13)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    smsIngestService.listPendingSms.mockResolvedValue({ items: [SAMPLE_PENDING] });
    smsIngestService.getPendingSmsCount.mockResolvedValue({ count: 1 });
    smsIngestService.approvePendingSms.mockResolvedValue({ pending: { ...SAMPLE_PENDING, status: 'approved' } });
    smsIngestService.dismissPendingSms.mockResolvedValue({ pending: { ...SAMPLE_PENDING, status: 'dismissed' } });
    bankAccountService.listAccounts.mockResolvedValue([
      { _id: '676000000000000000000020', name: 'NBE Main', accountType: 'Bank', last4: '3333', isArchived: false },
    ]);
    getCards.mockResolvedValue([
      { _id: '676000000000000000000010', name: 'NBE Titanium', bank: 'NBE', last4: '1111' },
    ]);
  });

  test('auto-opens Quick-Log modal on ?review=<id>, approves CreditCard SMS with createExpenditure: true, and passes jest-axe', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/expenditures/sms-inbox?review=676000000000000000000001']}>
        <SmsInboxPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('sms-quick-log-form')).toBeInTheDocument();
      expect(screen.getByLabelText(/Merchant \/ Description/i)).toHaveValue('Google One');
    });

    expect(screen.getByLabelText(/Amount \(EGP\)/i)).toHaveValue(179.99);
    expect(screen.getByLabelText(/Also record in Expenditure Analytics/i)).toBeChecked();

    const axeResults = await axe(container);
    expect(axeResults).toHaveNoViolations();

    await userEvent.click(screen.getByTestId('sms-ql-approve-btn'));

    await waitFor(() => {
      expect(smsIngestService.approvePendingSms).toHaveBeenCalledWith(
        '676000000000000000000001',
        expect.objectContaining({
          targetType: 'CreditCard',
          creditCardId: '676000000000000000000010',
          amount: 179.99,
          description: 'Google One',
          createExpenditure: true,
        })
      );
    });
  });
});
