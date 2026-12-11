// frontend/src/context/__tests__/ContextMemoization.test.js
import React from 'react';
import { render, screen, act, waitFor } from '@testing-library/react';
import { ToastProvider, useToast } from '../ToastContext';
import { BankProvider, useBankData } from '../BankContext';
import * as expenditureService from '../../services/expenditureService';

jest.mock('../../services/expenditureService', () => ({
  getLatestExpenditure: jest.fn(),
}));

describe('Phase A2-5b: Context Memoization & 300ms Delay Removal (T1, T2)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('T1: ToastProvider memoizes value so opening a toast does not re-render memoized useToast() consumers', () => {
    let renderCount = 0;
    let triggerToast = null;

    const MemoConsumer = React.memo(() => {
      renderCount += 1;
      const { showToast } = useToast();
      triggerToast = showToast;
      return <div data-testid="memo-consumer">Consumer</div>;
    });

    render(
      <ToastProvider>
        <MemoConsumer />
      </ToastProvider>
    );

    expect(renderCount).toBe(1);

    act(() => {
      triggerToast('Saved successfully', 'success', 0);
    });

    expect(screen.getByText('Saved successfully')).toBeInTheDocument();
    // Memoized child must NOT re-render when ToastProvider's internal `toasts` array updates
    expect(renderCount).toBe(1);
  });

  test('T2: BankProvider clears isLoading immediately after fetch settles without 300ms artificial delay', async () => {
    jest.useFakeTimers();
    try {
      expenditureService.getLatestExpenditure.mockResolvedValueOnce({ bank: 12000, cash: 500 });

      const BankConsumer = () => {
        const { bankAccountData, isLoading } = useBankData();
        return (
          <div>
            <span data-testid="bank-loading">{String(isLoading)}</span>
            <span data-testid="bank-balance">{bankAccountData?.bank || 0}</span>
          </div>
        );
      };

      render(
        <BankProvider>
          <BankConsumer />
        </BankProvider>
      );

      // Flush microtasks WITHOUT advancing 300ms fake timers
      await waitFor(() => {
        expect(screen.getByTestId('bank-loading')).toHaveTextContent('false');
      });
      expect(screen.getByTestId('bank-balance')).toHaveTextContent('12000');
    } finally {
      jest.useRealTimers();
    }
  });
});
