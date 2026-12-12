// frontend/src/pages/expenditure/__tests__/ExpenditureSearchAndImport.test.js
jest.mock('react-router-dom', () => {
  return require('../../../../node_modules/react-router/dist/development/index.js');
}, { virtual: true });

import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expectNoA11yViolations } from '../../../../tests/a11y/expectNoA11yViolations';
import ExpenditureLogPage from '../ExpenditureLogPage';
import * as expenditureService from '../../../services/expenditureService';

jest.mock('../../../services/expenditureService', () => ({
  getExpenditures: jest.fn(),
  getLatestExpenditure: jest.fn(),
  deleteExpenditure: jest.fn(),
  bulkUpdateCategory: jest.fn(),
  bulkDeleteExpenditures: jest.fn(),
  previewStatementImport: jest.fn(),
  commitStatementImport: jest.fn(),
}));

const mockShowToast = jest.fn();
jest.mock('../../../context/ToastContext', () => ({
  useToast: () => ({ showToast: mockShowToast }),
}));

jest.mock('../../../context/AuthContext', () => ({
  useCanModify: () => ({ canModify: true, isViewer: false }),
}));

describe('Phase A2-8b-1 (FEAT2-005): Multi-Facet Filters & StatementImportModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    expenditureService.getExpenditures.mockResolvedValue({ data: [], totalPages: 1 });
    expenditureService.getLatestExpenditure.mockResolvedValue({
      runningBalances: { bank: 10000, cash: 500, prepaid: 200 },
    });
  });

  test('applies multi-facet filters (category, paymentMethod, search) and clears all filters including selectedType', async () => {
    render(
      <MemoryRouter>
        <ExpenditureLogPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('expenditure-filter-bar')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/^category$/i), { target: { value: 'Groceries' } });
    fireEvent.change(screen.getByLabelText(/payment method/i), { target: { value: 'Bank' } });

    await waitFor(() => {
      expect(expenditureService.getExpenditures).toHaveBeenLastCalledWith(
        1,
        25,
        expect.objectContaining({
          category: 'Groceries',
          paymentMethod: 'Bank',
        })
      );
    });

    fireEvent.click(screen.getByTestId('clear-all-filters-btn'));
    await waitFor(() => {
      expect(expenditureService.getExpenditures).toHaveBeenLastCalledWith(1, 25, 'all');
    });
  });

  test('opens StatementImportModal, previews CSV with duplicates unchecked by default, commits selected rows with Idempotency-Key, and passes a11y', async () => {
    expenditureService.previewStatementImport.mockResolvedValueOnce({
      rows: [
        {
          rowIndex: 1,
          date: '2026-02-05',
          description: 'Uber Cairo',
          transactionValue: 150,
          transactionType: 'W',
          paymentMethod: 'Bank',
          category: 'Transport',
          matchedRuleName: 'Uber Rule',
          isDuplicate: true,
        },
        {
          rowIndex: 2,
          date: '2026-02-06',
          description: 'Carrefour Groceries',
          transactionValue: 450,
          transactionType: 'W',
          paymentMethod: 'Bank',
          category: 'Groceries',
          matchedRuleName: null,
          isDuplicate: false,
        },
      ],
      summary: {
        totalParsed: 2,
        validCount: 2,
        duplicateCount: 1,
        autoCategorizedCount: 1,
        truncated: false,
      },
    });
    expenditureService.commitStatementImport.mockResolvedValueOnce({
      importedCount: 1,
      earliestDate: '2026-02-06',
      latestBalances: { bank: 9550, cash: 500, prepaid: 200 },
    });

    const { container } = render(
      <MemoryRouter>
        <ExpenditureLogPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('open-statement-import-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('open-statement-import-btn'));
    expect(screen.getByTestId('statement-import-modal')).toBeInTheDocument();

    const csvFile = new File(['Date,Description,Amount\n2026-02-06,Carrefour,450'], 'bank.csv', {
      type: 'text/csv',
    });
    fireEvent.change(screen.getByTestId('statement-file-input'), { target: { files: [csvFile] } });
    fireEvent.click(screen.getByRole('button', { name: /analyze statement/i }));

    await waitFor(() => {
      expect(screen.getByTestId('import-preview-summary')).toBeInTheDocument();
    });

    // Duplicate row 1 unchecked by default; non-duplicate row 2 checked by default
    expect(screen.getByTestId('dup-badge-0')).toBeInTheDocument();
    expect(screen.getByTestId('commit-import-btn')).toHaveTextContent('Import Selected (1)');

    await expectNoA11yViolations(container);

    fireEvent.click(screen.getByTestId('commit-import-btn'));

    await waitFor(() => {
      expect(expenditureService.commitStatementImport).toHaveBeenCalledTimes(1);
    });

    const [submittedRows, options] = expenditureService.commitStatementImport.mock.calls[0];
    expect(submittedRows).toHaveLength(1);
    expect(submittedRows[0].description).toBe('Carrefour Groceries');
    expect(options.headers['Idempotency-Key']).toBeTruthy();
  });
});
