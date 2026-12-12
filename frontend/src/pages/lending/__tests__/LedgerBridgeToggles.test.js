// frontend/src/pages/lending/__tests__/LedgerBridgeToggles.test.js
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { axe, toHaveNoViolations } from 'jest-axe';
import AddTransactionForm from '../AddTransactionForm';
import RealEstateForm from '../../real-estate/RealEstateForm';

expect.extend(toHaveNoViolations);

describe('Phase A2-8c-3: Optional Ledger Bridge Form Toggles (R3, NFR3)', () => {
  test('AddTransactionForm defaults syncToLedger to false, submits paymentMethod when checked, and passes jest-axe', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    const { container } = render(
      <AddTransactionForm isOpen={true} onClose={jest.fn()} onSubmit={onSubmit} defaultType="repay" />
    );

    const checkbox = screen.getByTestId('lending-sync-ledger-checkbox');
    expect(checkbox).not.toBeChecked();
    expect(screen.queryByTestId('lending-payment-method-select')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Amount \(EGP\)/i), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: /Record Transaction/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'repay',
          amountInPiastres: 50000,
          syncToLedger: false,
        })
      );
    });

    onSubmit.mockClear();
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();

    const methodSelect = screen.getByTestId('lending-payment-method-select');
    fireEvent.change(methodSelect, { target: { value: 'Cash' } });
    fireEvent.change(screen.getByLabelText(/Amount \(EGP\)/i), { target: { value: '250' } });
    fireEvent.click(screen.getByRole('button', { name: /Record Transaction/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          amountInPiastres: 25000,
          syncToLedger: true,
          paymentMethod: 'Cash',
        })
      );
    });

    expect(await axe(container)).toHaveNoViolations();
  });

  test('RealEstateForm defaults syncToLedger to false, submits paymentMethod when checked, hides toggle in Owned edit mode, and passes jest-axe', async () => {
    const onSubmit = jest.fn();
    const { container } = render(
      <MemoryRouter>
        <RealEstateForm onSubmit={onSubmit} isSubmitting={false} isEditing={false} />
      </MemoryRouter>
    );

    const checkbox = screen.getByTestId('re-sync-ledger-checkbox');
    expect(checkbox).not.toBeChecked();

    fireEvent.change(screen.getByLabelText(/Property Name/i), { target: { value: 'Maadi Flat' } });
    fireEvent.change(screen.getByLabelText(/Purchase Price/i), { target: { value: '1200000' } });
    fireEvent.change(screen.getByLabelText(/Current Market Valuation/i), { target: { value: '1400000' } });

    fireEvent.click(checkbox);
    fireEvent.change(screen.getByTestId('re-payment-method-select'), { target: { value: 'Cash' } });
    fireEvent.click(screen.getByRole('button', { name: /Add Property/i }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Maadi Flat',
        purchasePrice: 1200000,
        syncToLedger: true,
        paymentMethod: 'Cash',
      })
    );

    expect(await axe(container)).toHaveNoViolations();

    // Edit mode with status === 'Owned' hides the sale-bridge toggle
    const { unmount } = render(
      <MemoryRouter>
        <RealEstateForm
          onSubmit={jest.fn()}
          isSubmitting={false}
          isEditing={true}
          initialData={{
            name: 'Owned Villa',
            purchasePrice: 2000000,
            currentValuation: 2500000,
            purchaseDate: '2025-01-01',
            status: 'Owned',
          }}
        />
      </MemoryRouter>
    );
    expect(screen.getAllByTestId('re-sync-ledger-checkbox')).toHaveLength(1); // Only from first render
    unmount();
  });
});
