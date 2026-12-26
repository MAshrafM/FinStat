// frontend/src/pages/__tests__/doubleSubmitGuard.test.js
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

import TradeForm from '../trades/TradeForm';
import ExpenditureForm from '../expenditure/ExpenditureForm';
import CertificateForm from '../certificates/CertificateForm';
import AddTransactionModal from '../credit-cards/AddTransactionModal';
import EditTransactionModal from '../credit-cards/EditTransactionModal';
import AddCardModal from '../credit-cards/AddCardModal';
import EditCardModal from '../credit-cards/EditCardModal';
import PartialPaymentModal from '../credit-cards/PartialPaymentModal';
import CertificateDetailPage from '../certificates/CertificateDetailPage';

import * as creditCardService from '../../services/creditCardService';
import * as certificateService from '../../services/certificateService';
import * as categorizationRuleService from '../../services/categorizationRuleService';
import * as currencyService from '../../services/currencyService';

jest.mock('../../context/DataContext', () => ({
  useData: () => ({
    trades: [],
    portfolioSummary: [],
    refreshData: jest.fn(),
  }),
}));

jest.mock('../../context/ToastContext', () => ({
  useToast: () => ({
    showToast: jest.fn(),
    addToast: jest.fn(),
  }),
}));

jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({
    user: { role: 'manager', _id: 'u1' },
    isAdmin: false,
    canModify: true,
    isViewer: false,
  }),
  useCanModify: () => ({ canModify: true }),
}));

jest.mock('../../services/categorizationRuleService', () => ({
  getRules: jest.fn().mockResolvedValue([]),
}));

jest.mock('../../services/currencyService', () => ({
  getCurrencyPrice: jest.fn().mockResolvedValue({ USD: 50 }),
}));

jest.mock('../../services/creditCardService', () => ({
  createTransaction: jest.fn(),
  updateTransaction: jest.fn(),
  createCard: jest.fn(),
  updateCard: jest.fn(),
  makePartialPayment: jest.fn(),
}));

jest.mock('../../services/certificateService', () => ({
  getCertificateById: jest.fn(),
  getAccruedInterest: jest.fn(),
  withdrawCertificate: jest.fn(),
  deleteCertificate: jest.fn(),
  processCertificatePayout: jest.fn(),
}));

jest.mock(
  'react-router-dom',
  () => ({
    MemoryRouter: ({ children }) => <div>{children}</div>,
    Link: ({ children, to, ...rest }) => (
      <a href={to} {...rest}>
        {children}
      </a>
    ),
    useParams: () => ({ id: 'cert-1' }),
    useNavigate: () => jest.fn(),
  }));

jest.mock('react-chartjs-2', () => ({
  Line: () => <div data-testid="mock-chart" />,
}));

describe('AUD2-FE-004: Double-Submit Protection Across All 9 Financial Forms & Modals', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    categorizationRuleService.getRules.mockResolvedValue([]);
    currencyService.getCurrencyPrice.mockResolvedValue({ USD: 50 });
  });

  const pendingPromise = () => {
    let resolveFn;
    const promise = new Promise((resolve) => {
      resolveFn = resolve;
    });
    return { promise, resolveFn };
  };

  it('1. TradeForm blocks double-submit and passes Idempotency-Key', async () => {
    const { promise, resolveFn } = pendingPromise();
    const onFormSubmit = jest.fn(() => promise);

    render(
      <TradeForm
        onFormSubmit={onFormSubmit}
        initialData={{
          broker: 'Thndr',
          type: 'TopUp',
          totalValue: 1000,
          date: '2026-10-10',
        }}
      />
    );

    const submitBtn = screen.getByRole('button', { name: /create trade/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    expect(onFormSubmit).toHaveBeenCalledTimes(1);
    expect(onFormSubmit.mock.calls[0][1].headers['Idempotency-Key']).toBeTruthy();
    expect(submitBtn).toBeDisabled();

    resolveFn();
    await waitFor(() => expect(submitBtn).not.toBeDisabled());
  });

  it('2. ExpenditureForm blocks double-submit and passes Idempotency-Key', async () => {
    const { promise, resolveFn } = pendingPromise();
    const onSubmit = jest.fn(() => promise);

    render(
      <ExpenditureForm
        onSubmit={onSubmit}
        mode="create"
        initialData={{
          transactionValue: 250,
          transactionType: 'W',
          paymentMethod: 'Bank',
          description: 'Groceries',
          categories: ['Food'],
          date: '2026-10-10',
        }}
      />
    );

    fireEvent.change(screen.getByPlaceholderText(/enter amount in egp/i), { target: { value: '250' } });

    const submitBtn = screen.getByRole('button', { name: /create new log/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][1].headers['Idempotency-Key']).toBeTruthy();
    expect(submitBtn).toBeDisabled();

    resolveFn();
    await waitFor(() => expect(submitBtn).not.toBeDisabled());
  });

  it('3. CertificateForm blocks double-submit and passes Idempotency-Key', async () => {
    const { promise, resolveFn } = pendingPromise();
    const onFormSubmit = jest.fn(() => promise);

    render(<CertificateForm onFormSubmit={onFormSubmit} />);

    fireEvent.change(screen.getByLabelText(/certificate name/i), { target: { value: 'Platinum 3Y' } });
    fireEvent.change(screen.getByLabelText(/period \(in months\)/i), { target: { value: '36' } });
    fireEvent.change(screen.getByLabelText(/principal amount \(egp\)/i), { target: { value: '50000' } });
    fireEvent.change(screen.getByLabelText(/annual interest rate \(%\)/i), { target: { value: '20' } });

    const submitBtn = screen.getByRole('button', { name: /create certificate/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    expect(onFormSubmit).toHaveBeenCalledTimes(1);
    expect(onFormSubmit.mock.calls[0][1].headers['Idempotency-Key']).toBeTruthy();
    expect(submitBtn).toBeDisabled();

    resolveFn();
    await waitFor(() => expect(submitBtn).not.toBeDisabled());
  });

  it('4. AddTransactionModal blocks double-submit and passes Idempotency-Key', async () => {
    const { promise, resolveFn } = pendingPromise();
    creditCardService.createTransaction.mockReturnValue(promise);

    render(
      <AddTransactionModal
        isOpen={true}
        onClose={jest.fn()}
        cardId="card-1"
        onTransactionAdded={jest.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText(/merchant \/ description/i), { target: { value: 'Coffee' } });
    fireEvent.change(screen.getByLabelText(/amount \(egp\)/i), { target: { value: '120' } });

    const submitBtn = screen.getByRole('button', { name: /add transaction/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    expect(creditCardService.createTransaction).toHaveBeenCalledTimes(1);
    expect(creditCardService.createTransaction.mock.calls[0][1].headers['Idempotency-Key']).toBeTruthy();
    expect(submitBtn).toBeDisabled();

    resolveFn({ _id: 'tx-1' });
    await waitFor(() => expect(submitBtn).not.toBeDisabled());
  });

  it('5. EditTransactionModal blocks double-submit and passes Idempotency-Key', async () => {
    const { promise, resolveFn } = pendingPromise();
    creditCardService.updateTransaction.mockReturnValue(promise);

    render(
      <EditTransactionModal
        isOpen={true}
        onClose={jest.fn()}
        onTransactionUpdated={jest.fn()}
        transaction={{
          _id: 'tx-1',
          description: 'Coffee',
          category: 'Food',
          amount: 120,
          currency: 'EGP',
          date: '2026-10-10',
          type: 'Purchase',
          createExpenditure: true,
        }}
      />
    );

    const submitBtn = screen.getByRole('button', { name: /save changes/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    expect(creditCardService.updateTransaction).toHaveBeenCalledTimes(1);
    expect(creditCardService.updateTransaction.mock.calls[0][2].headers['Idempotency-Key']).toBeTruthy();
    expect(submitBtn).toBeDisabled();

    resolveFn({ _id: 'tx-1' });
    await waitFor(() => expect(submitBtn).not.toBeDisabled());
  });

  it('6. AddCardModal blocks double-submit and passes Idempotency-Key', async () => {
    const { promise, resolveFn } = pendingPromise();
    creditCardService.createCard.mockReturnValue(promise);

    render(<AddCardModal isOpen={true} onClose={jest.fn()} onCardAdded={jest.fn()} />);

    fireEvent.change(screen.getByLabelText(/card name/i), { target: { value: 'Visa Gold' } });
    fireEvent.change(screen.getByLabelText(/^bank$/i), { target: { value: 'CIB' } });
    fireEvent.change(screen.getByLabelText(/card last 4 digits/i), { target: { value: '4455' } });
    fireEvent.change(screen.getByLabelText(/credit limit/i), { target: { value: '50000' } });
    fireEvent.change(screen.getByLabelText(/billing cycle day/i), { target: { value: '25' } });

    const submitBtn = screen.getByRole('button', { name: /add card/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    expect(creditCardService.createCard).toHaveBeenCalledTimes(1);
    expect(creditCardService.createCard.mock.calls[0][1].headers['Idempotency-Key']).toBeTruthy();
    expect(submitBtn).toBeDisabled();

    resolveFn({ _id: 'c1' });
    await waitFor(() => expect(submitBtn).not.toBeDisabled());
  });

  it('7. EditCardModal blocks double-submit and passes Idempotency-Key', async () => {
    const { promise, resolveFn } = pendingPromise();
    creditCardService.updateCard.mockReturnValue(promise);

    render(
      <EditCardModal
        isOpen={true}
        onClose={jest.fn()}
        onCardUpdated={jest.fn()}
        card={{ _id: 'c1', name: 'Visa Gold', bank: 'CIB', last4: '4455', limit: 50000, billingCycleDay: 25 }}
      />
    );

    const submitBtn = screen.getByRole('button', { name: /save changes/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    expect(creditCardService.updateCard).toHaveBeenCalledTimes(1);
    expect(creditCardService.updateCard.mock.calls[0][2].headers['Idempotency-Key']).toBeTruthy();
    expect(submitBtn).toBeDisabled();

    resolveFn({ _id: 'c1' });
    await waitFor(() => expect(submitBtn).not.toBeDisabled());
  });

  it('8. PartialPaymentModal blocks double-submit and passes Idempotency-Key', async () => {
    const { promise, resolveFn } = pendingPromise();
    creditCardService.makePartialPayment.mockReturnValue(promise);

    render(
      <PartialPaymentModal
        isOpen={true}
        onClose={jest.fn()}
        onPaymentMade={jest.fn()}
        transaction={{ _id: 'tx-1', description: 'Laptop', amount: 5000, paidAmount: 0 }}
      />
    );

    fireEvent.change(screen.getByLabelText(/payment amount/i), { target: { value: '1000' } });

    const submitBtn = screen.getByRole('button', { name: /submit settlement payment/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    expect(creditCardService.makePartialPayment).toHaveBeenCalledTimes(1);
    expect(creditCardService.makePartialPayment.mock.calls[0][1].headers['Idempotency-Key']).toBeTruthy();
    expect(submitBtn).toBeDisabled();

    resolveFn({ _id: 'pay-1' });
    await waitFor(() => expect(submitBtn).not.toBeDisabled());
  });

  it('9. CertificateDetailPage handleConfirmDelete blocks double-confirm and passes Idempotency-Key', async () => {
    const { promise, resolveFn } = pendingPromise();
    certificateService.getCertificateById.mockResolvedValue({
      _id: 'cert-1',
      name: 'Platinum CD',
      bank: 'NBE',
      amount: 100000,
      interest: 20,
      period: 36,
      startDate: '2026-01-01T00:00:00Z',
      maturityDate: '2029-01-01T00:00:00Z',
      status: 'active',
      payoutInterval: 'monthly',
      trajectory: { labels: [], actualSeries: [], projectedSeries: [] },
    });
    certificateService.getAccruedInterest.mockResolvedValue({
      accruedInterest: 1000,
      trajectory: { labels: [], principalSeries: [], interestSeries: [], totalSeries: [], rows: [] },
    });
    certificateService.deleteCertificate.mockReturnValue(promise);

    render(<CertificateDetailPage />);

    const deleteTrigger = await screen.findByRole('button', { name: /^delete$/i });
    fireEvent.click(deleteTrigger);

    const confirmButtons = await screen.findAllByRole('button', { name: /^delete$/i });
    const confirmBtn = confirmButtons[confirmButtons.length - 1];
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    expect(certificateService.deleteCertificate).toHaveBeenCalledTimes(1);
    expect(certificateService.deleteCertificate.mock.calls[0][1].headers['Idempotency-Key']).toBeTruthy();

    resolveFn({ msg: 'deleted' });
  });
});
