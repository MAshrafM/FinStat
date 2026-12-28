// frontend/src/pages/trades/__tests__/TradeForm.test.js
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import TradeForm from '../TradeForm';
import { ToastProvider } from '../../../context/ToastContext';
import * as DataContext from '../../../context/DataContext';

expect.extend(toHaveNoViolations);

const mockOpenPosData = [
  {
    _id: { stockCode: 'COMI.CA', broker: 'Thndr', iteration: 1 },
    currentShares: 500,
    avgPrice: 75.50,
    targetSell: 90.00,
  },
];

const mockTradesData = [
  { stockCode: 'COMI.CA', broker: 'Thndr', iteration: 1 },
];

const renderComponent = (props = {}) => {
  jest.spyOn(DataContext, 'useData').mockReturnValue({
    openPosData: mockOpenPosData,
    tradesData: mockTradesData,
  });

  return render(
    <ToastProvider>
      <TradeForm onFormSubmit={jest.fn()} {...props} />
    </ToastProvider>
  );
};

describe('TradeForm', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('1. renders all standard form controls with associated labels', () => {
    renderComponent();
    expect(screen.getByLabelText(/^Date$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Broker$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Transaction Type$/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Create Trade/i })).toBeInTheDocument();
  });

  test('2. shows custom broker input when "Other" is selected', () => {
    renderComponent();
    const brokerSelect = screen.getByLabelText(/^Broker$/i);
    fireEvent.change(brokerSelect, { target: { value: 'Other' } });

    expect(screen.getByLabelText(/Custom Broker Name/i)).toBeInTheDocument();
  });

  test('3. auto-calculates total value for Buy transactions', () => {
    renderComponent();
    const sharesInput = screen.getByLabelText(/^Shares$/i);
    const priceInput = screen.getByLabelText(/^Price per Share$/i);

    fireEvent.change(sharesInput, { target: { value: '100' } });
    fireEvent.change(priceInput, { target: { value: '50' } });

    const totalInput = screen.getByLabelText(/^Total Value$/i);
    expect(totalInput.value).toMatch(/5,000/);
  });

  test('4. displays stock info card when stock to sell is chosen', () => {
    renderComponent({ initialData: { type: 'Sell' } });
    const selectStock = screen.getByLabelText(/Select Stock to Sell/i);
    fireEvent.change(selectStock, { target: { value: 'COMI.CA' } });

    expect(screen.getByText(/Current Shares:/i)).toBeInTheDocument();
    expect(screen.getAllByText(/500/).length).toBeGreaterThanOrEqual(1);
  });

  test('5. shows warning when sell quantity exceeds available holdings', () => {
    renderComponent({ initialData: { type: 'Sell' } });
    const selectStock = screen.getByLabelText(/Select Stock to Sell/i);
    fireEvent.change(selectStock, { target: { value: 'COMI.CA' } });

    const sharesInput = screen.getByLabelText(/^Shares$/i);
    fireEvent.change(sharesInput, { target: { value: '600' } });

    expect(screen.getByText(/Cannot sell more than 500 shares/i)).toBeInTheDocument();
  });

  test('6. submits form with valid Buy payload', () => {
    const handleSubmit = jest.fn();
    renderComponent({ onFormSubmit: handleSubmit });

    const stockInput = screen.getByLabelText(/^Stock Code$/i);
    const sharesInput = screen.getByLabelText(/^Shares$/i);
    const priceInput = screen.getByLabelText(/^Price per Share$/i);

    fireEvent.change(stockInput, { target: { value: 'ABUK.CA' } });
    fireEvent.change(sharesInput, { target: { value: '10' } });
    fireEvent.change(priceInput, { target: { value: '100' } });

    const submitBtn = screen.getByRole('button', { name: /Create Trade/i });
    fireEvent.click(submitBtn);

    expect(handleSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'Buy',
        stockCode: 'ABUK.CA',
        shares: 10,
        price: 100,
      }),
      expect.objectContaining({
        headers: expect.objectContaining({ 'Idempotency-Key': expect.any(String) }),
      })
    );
  });

  test('7. renders cash fields when type is TopUp', () => {
    renderComponent({ initialData: { type: 'TopUp' } });
    expect(screen.getByLabelText(/^Amount$/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Shares$/i)).not.toBeInTheDocument();
  });

  test('8. renders Cash Dividend calculator with held position, % and EGP fee modes, net broker credit, and submits shares: 0', async () => {
    const handleSubmit = jest.fn();
    const { container } = renderComponent({ onFormSubmit: handleSubmit, initialData: { type: 'Dividend' } });

    const posSelect = screen.getByLabelText(/Select Held Position/i);
    fireEvent.change(posSelect, { target: { value: 'COMI.CA' } });

    expect(screen.getByTestId('dividend-position-info')).toHaveTextContent('500');
    expect(screen.getByLabelText(/Eligible Shares Held/i)).toHaveValue(500);

    // 500 shares * 2.00 EGP = 1,000.00 gross; 10% tax = 100.00 -> net = 900.00
    fireEvent.change(screen.getByLabelText(/Dividend per Share/i), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/Fees \/ Withholding Tax/i), { target: { value: '10' } });
    expect(screen.getByTestId('dividend-net-wallet')).toHaveTextContent('900.00');

    // Switch to fixed EGP fee = 25 -> net = 975.00
    fireEvent.click(screen.getByRole('button', { name: /EGP Amount/i }));
    fireEvent.change(screen.getByLabelText(/Fees \/ Withholding Tax/i), { target: { value: '25' } });
    expect(screen.getByTestId('dividend-net-wallet')).toHaveTextContent('975.00');

    const results = await axe(container);
    expect(results).toHaveNoViolations();

    fireEvent.click(screen.getByRole('button', { name: /Create Trade/i }));
    expect(handleSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'Dividend',
        broker: 'Thndr',
        stockCode: 'COMI.CA',
        shares: 0,
        price: 2,
        fees: 25,
        totalValue: 975,
        iteration: 1,
      }),
      expect.objectContaining({
        headers: expect.objectContaining({ 'Idempotency-Key': expect.any(String) }),
      })
    );
  });

  test('9. pre-fills initialData when isEdit is true', () => {
    const initialData = {
      _id: 'trade-edit-1',
      date: '2026-01-10T00:00:00Z',
      broker: 'Thndr',
      type: 'Buy',
      stockCode: 'COMI.CA',
      shares: 150,
      price: 80,
      fees: 20,
      totalValue: 12020,
      iteration: 1,
    };

    renderComponent({ initialData, isEdit: true });
    expect(screen.getByRole('button', { name: /Update Trade/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Stock Code$/i)).toHaveValue('COMI.CA');
    expect(screen.getByLabelText(/^Shares$/i)).toHaveValue(150);
  });

  test('10. has 0 accessibility violations with jest-axe', async () => {
    const { container } = renderComponent();
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test('11. omits Stock Split from new trade dropdown but preserves split ratio field when editing legacy Split trade', () => {
    renderComponent();
    const typeSelect = screen.getByLabelText(/^Transaction Type$/i);
    expect(typeSelect).not.toHaveTextContent('Stock Split');

    renderComponent({ initialData: { type: 'Split', splitRatio: 2 }, isEdit: true });
    expect(screen.getByLabelText(/Split Ratio/i)).toBeInTheDocument();
  });

  test('12. auto-calculates iteration for new Buy trade based on open positions and past trades', () => {
    renderComponent();
    const stockInput = screen.getByLabelText(/^Stock Code$/i);
    fireEvent.change(stockInput, { target: { value: 'COMI.CA' } });
    const iterationInput = screen.getByLabelText(/Iteration/i);
    expect(iterationInput).toHaveValue(1);
  });
});
