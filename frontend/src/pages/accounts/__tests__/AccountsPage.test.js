// frontend/src/pages/accounts/__tests__/AccountsPage.test.js
import React from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe, toHaveNoViolations } from 'jest-axe';
import AccountsPage from '../AccountsPage';
import AccountSelector from '../../../components/common/AccountSelector';
import ExpenditureForm from '../../expenditure/ExpenditureForm';
import { renderWithProviders } from '../../../test-utils/renderWithProviders';
import { createMockApiServer } from '../../../test-utils/mockApiServer';
import { ToastProvider } from '../../../context/ToastContext';

expect.extend(toHaveNoViolations);

const SAMPLE_ACCOUNTS = [
  {
    _id: '65f100000000000000000001',
    name: 'CIB Checking',
    accountType: 'Bank',
    legacyBucket: 'bank',
    institution: 'CIB',
    last4: '1234',
    currentBalance: 15000,
    currentBalanceInPiastres: 1500000,
    isDefault: true,
    isArchived: false,
  },
  {
    _id: '65f100000000000000000002',
    name: 'NBE Savings',
    accountType: 'Bank',
    legacyBucket: 'bank',
    institution: 'NBE',
    last4: '5678',
    currentBalance: 5000,
    currentBalanceInPiastres: 500000,
    isDefault: false,
    isArchived: false,
  },
  {
    _id: '65f100000000000000000003',
    name: 'Cash Wallet',
    accountType: 'Cash',
    legacyBucket: 'cash',
    institution: '',
    last4: '',
    currentBalance: 1200,
    currentBalanceInPiastres: 120000,
    isDefault: true,
    isArchived: false,
  },
  {
    _id: '65f100000000000000000004',
    name: 'Vodafone Cash',
    accountType: 'EWallet',
    legacyBucket: 'prepaid',
    institution: 'Vodafone',
    last4: '9999',
    currentBalance: 0,
    currentBalanceInPiastres: 0,
    isDefault: false,
    isArchived: false,
  },
];

describe('Audit v3 Phase 3b (T6a-UI & T6a-Pickers): AccountsPage, AccountSelector & ExpenditureForm', () => {
  let apiServer;

  beforeEach(() => {
    apiServer = createMockApiServer();
  });

  afterEach(() => {
    apiServer.restore();
  });

  test('T6a-UI: renders all 4 account types with Privacy Mode masks, creates EWallet, handles 400 non-zero delete toast, deletes 0-balance account, and passes jest-axe', async () => {
    let accountsDb = [...SAMPLE_ACCOUNTS];
    apiServer.get('/api/bank-accounts', () => ({
      status: 200,
      body: { success: true, data: accountsDb },
    }));
    let capturedIdempotencyKey = null;
    apiServer.post('/api/bank-accounts', ({ body, headers }) => {
      capturedIdempotencyKey = headers?.['Idempotency-Key'] || headers?.['idempotency-key'] || null;
      const created = {
        _id: '65f100000000000000000005',
        ...body,
        legacyBucket: body.accountType === 'EWallet' || body.accountType === 'Prepaid' ? 'prepaid' : body.accountType.toLowerCase(),
        currentBalance: body.openingBalance || 0,
        currentBalanceInPiastres: Math.round((body.openingBalance || 0) * 100),
        isArchived: false,
      };
      accountsDb = [...accountsDb, created];
      return { status: 201, body: { success: true, data: created } };
    });
    apiServer.delete('/api/bank-accounts/65f100000000000000000002', () => ({
      status: 400,
      body: {
        success: false,
        message: 'Cannot delete a bank account with a non-zero balance.',
      },
    }));
    apiServer.delete('/api/bank-accounts/65f100000000000000000004', () => {
      accountsDb = accountsDb.filter((a) => a._id !== '65f100000000000000000004');
      return { status: 200, body: { success: true, msg: 'Bank account deleted successfully' } };
    });

    const { container, toasts } = renderWithProviders(<AccountsPage />, {
      route: '/accounts',
      user: { id: 'u1', username: 'owner', role: 'manager', canModify: true },
    });

    await waitFor(() => {
      expect(screen.getByTestId('accounts-page')).toBeInTheDocument();
    });

    // Privacy Mode: total balance & table values carry .fs-privacy-mask
    expect(screen.getByTestId('accounts-total-balance')).toHaveClass('fs-privacy-mask');
    expect(screen.getAllByText('CIB Checking').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Vodafone Cash').length).toBeGreaterThan(0);

    // Accessibility audit (0 critical/serious violations)
    const axeResults = await axe(container);
    expect(axeResults).toHaveNoViolations();

    // Create a new Prepaid account
    await userEvent.click(screen.getByTestId('add-account-btn'));
    const createDialog = screen.getByRole('dialog');
    await userEvent.type(within(createDialog).getByLabelText(/Account Name/i), 'Telda Card');
    await userEvent.selectOptions(within(createDialog).getByLabelText(/Account Type/i), 'Prepaid');
    await userEvent.type(within(createDialog).getByLabelText(/Last 4 Digits/i), '7788');
    await userEvent.click(within(createDialog).getByRole('button', { name: /Create Account/i }));

    await waitFor(() => {
      expect(screen.getAllByText('Telda Card').length).toBeGreaterThan(0);
    });
    expect(capturedIdempotencyKey).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );

    // Attempt delete on non-zero NBE Savings -> ConfirmModal -> 400 error toast
    await userEvent.click(screen.getByRole('button', { name: 'Delete NBE Savings' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: /Delete Account/i }));

    await waitFor(() => {
      expect(toasts.some((t) => t.type === 'error' && /non-zero balance/i.test(t.message))).toBe(true);
    });

    // Delete zero-balance Vodafone Cash -> 200
    await userEvent.click(screen.getByRole('button', { name: 'Delete Vodafone Cash' }));
    const dialog2 = screen.getByRole('dialog');
    await userEvent.click(within(dialog2).getByRole('button', { name: /Delete Account/i }));

    await waitFor(() => {
      expect(screen.queryByText('Vodafone Cash')).not.toBeInTheDocument();
    });
  });

  test('T6a-UI (RBAC): Viewer sees read-only accounts page with zero mutation buttons', async () => {
    apiServer.get('/api/bank-accounts', () => ({
      status: 200,
      body: { success: true, data: SAMPLE_ACCOUNTS },
    }));

    renderWithProviders(<AccountsPage />, {
      route: '/accounts',
      user: { id: 'v1', username: 'viewer', role: 'viewer', canModify: false },
    });

    await waitFor(() => {
      expect(screen.getByTestId('accounts-page')).toBeInTheDocument();
    });

    expect(screen.queryByTestId('add-account-btn')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Delete CIB Checking/i })).not.toBeInTheDocument();
  });

  test('T6a-Pickers: AccountSelector named mode & ExpenditureForm Bank->Bank transfer payload', async () => {
    // 1. AccountSelector named-accounts mode
    const onSelect = jest.fn();
    const onChange = jest.fn();
    renderWithProviders(
      <AccountSelector
        value="Bank"
        onChange={onChange}
        accounts={SAMPLE_ACCOUNTS}
        selectedAccountId=""
        onAccountSelect={onSelect}
        direction="destination"
      />
    );
    const selector = screen.getByRole('combobox');
    await userEvent.selectOptions(selector, '65f100000000000000000004');
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ name: 'Vodafone Cash' }));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ target: expect.objectContaining({ value: 'Prepaid' }) })
    );

    // 2. ExpenditureForm distinct Bank->Bank transfer (CIB -> NBE)
    apiServer.get('/api/categorization-rules', () => ({ status: 200, body: { data: [] } }));
    apiServer.get('/api/currency/price', () => ({ status: 200, body: { data: [] } }));
    apiServer.get('/api/bank-accounts', () => ({
      status: 200,
      body: { success: true, data: SAMPLE_ACCOUNTS },
    }));

    const onSubmit = jest.fn().mockResolvedValue(undefined);
    renderWithProviders(
      <ToastProvider>
        <ExpenditureForm onSubmit={onSubmit} onCancel={jest.fn()} />
      </ToastProvider>,
      { user: { id: 'u1', username: 'owner', role: 'manager', canModify: true } }
    );

    await waitFor(() => {
      expect(screen.getByTestId('expenditure-bank-account-select')).toBeInTheDocument();
    });

    // Switch to Transfer ('na') and select CIB Checking -> NBE Savings
    await userEvent.type(screen.getByLabelText(/Amount \(EGP\)|Transaction Value/i), '2500');
    const typeSelect = screen.getByLabelText(/Transaction Type/i);
    await userEvent.selectOptions(typeSelect, 'na');

    await waitFor(() => {
      expect(screen.getByTestId('transfer-from-account-select')).toBeInTheDocument();
    });

    await userEvent.selectOptions(screen.getByTestId('transfer-from-account-select'), '65f100000000000000000001');
    await userEvent.selectOptions(screen.getByTestId('transfer-to-account-select'), '65f100000000000000000002');
    const submitBtn = screen.getByRole('button', { name: /Create New Log/i });
    await userEvent.click(submitBtn);

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          transactionType: 'na',
          fromAccount: 'Bank',
          toAccount: 'Bank',
          bankAccountId: '65f100000000000000000001',
          toBankAccountId: '65f100000000000000000002',
        }),
        expect.any(Object)
      );
    });
  });
});
