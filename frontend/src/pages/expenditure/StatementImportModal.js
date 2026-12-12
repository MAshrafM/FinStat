// frontend/src/pages/expenditure/StatementImportModal.js
import React, { useState, useMemo } from 'react';
import { Upload, X, CheckCircle2, AlertTriangle, FileSpreadsheet } from 'lucide-react';
import { previewStatementImport, commitStatementImport } from '../../services/expenditureService';
import { EXPENDITURE_CATEGORIES } from '../../constants/categories';
import { formatCurrency } from '../../utils/formatters';
import useSubmitGuard from '../../hooks/useSubmitGuard';
import { useToast } from '../../context/ToastContext';
import './StatementImportModal.css';

const PAYMENT_METHODS = ['Bank', 'Cash', 'Prepaid', 'Credit Card'];

const StatementImportModal = ({ isOpen, onClose, onImportSuccess }) => {
  const { showToast } = useToast();
  const { isSubmitting, runWithGuard } = useSubmitGuard();

  const [step, setStep] = useState('upload'); // 'upload' | 'preview'
  const [selectedFile, setSelectedFile] = useState(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [previewRows, setPreviewRows] = useState([]);
  const [summary, setSummary] = useState(null);
  const [checkedIndices, setCheckedIndices] = useState(new Set());

  const categoryNames = useMemo(() => {
    const names = EXPENDITURE_CATEGORIES.map((c) => c.name);
    if (!names.includes('Other')) names.push('Other');
    return names;
  }, []);

  if (!isOpen) return null;

  const resetAndClose = () => {
    setStep('upload');
    setSelectedFile(null);
    setErrorMessage('');
    setPreviewRows([]);
    setSummary(null);
    setCheckedIndices(new Set());
    onClose();
  };

  const handleAnalyze = async (e) => {
    e.preventDefault();
    if (!selectedFile) {
      setErrorMessage('Please choose a .csv or .xlsx bank statement file.');
      return;
    }

    setIsAnalyzing(true);
    setErrorMessage('');
    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      const res = await previewStatementImport(formData);
      const rows = Array.isArray(res?.rows) ? res.rows : [];
      setPreviewRows(rows);
      setSummary(res?.summary || null);
      // Select non-duplicate rows by default; duplicates stay unchecked for safety
      const initialChecked = new Set();
      rows.forEach((r, idx) => {
        if (!r.isDuplicate) initialChecked.add(idx);
      });
      setCheckedIndices(initialChecked);
      setStep('preview');
    } catch (err) {
      setErrorMessage(err?.message || 'Failed to parse statement file. Please check the format.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const toggleRow = (idx) => {
    setCheckedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const handleSelectNonDuplicates = () => {
    const next = new Set();
    previewRows.forEach((r, idx) => {
      if (!r.isDuplicate) next.add(idx);
    });
    setCheckedIndices(next);
  };

  const handleSelectAll = () => {
    if (checkedIndices.size === previewRows.length) {
      setCheckedIndices(new Set());
    } else {
      setCheckedIndices(new Set(previewRows.map((_, idx) => idx)));
    }
  };

  const handleRowFieldChange = (idx, field, value) => {
    setPreviewRows((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row))
    );
  };

  const handleCommit = async () => {
    const selectedRows = previewRows
      .filter((_, idx) => checkedIndices.has(idx))
      .map((r) => ({
        date: r.date,
        description: r.description,
        transactionValue: Number(r.transactionValue),
        transactionType: r.transactionType,
        paymentMethod: r.paymentMethod,
        category: r.category,
      }));

    if (selectedRows.length === 0) {
      setErrorMessage('Select at least one row to import.');
      return;
    }

    setErrorMessage('');
    await runWithGuard(async ({ idempotencyKey }) => {
      try {
        const res = await commitStatementImport(selectedRows, {
          headers: { 'Idempotency-Key': idempotencyKey },
        });
        const count = res?.importedCount ?? selectedRows.length;
        showToast(`Imported ${count} statement transaction${count === 1 ? '' : 's'} successfully`, 'success');
        if (onImportSuccess) onImportSuccess(res);
        resetAndClose();
      } catch (err) {
        setErrorMessage(err?.message || 'Failed to commit imported rows.');
      }
    });
  };

  return (
    <div
      className="import-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="statement-import-title"
      data-testid="statement-import-modal"
    >
      <div className="import-modal-card">
        <header className="import-modal-header">
          <div className="import-modal-title-wrap">
            <FileSpreadsheet size={20} aria-hidden="true" />
            <h2 id="statement-import-title">Import Bank Statement (CSV / XLSX)</h2>
          </div>
          <button
            type="button"
            className="fs-btn fs-btn-ghost import-modal-close"
            onClick={resetAndClose}
            aria-label="Close statement import modal"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        {errorMessage && (
          <div className="import-modal-alert" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        {step === 'upload' && (
          <form onSubmit={handleAnalyze} className="import-upload-form">
            <p className="import-upload-help">
              Upload a bank or card statement (<code>.csv</code> or <code>.xlsx</code>, up to 5 MB, max 200 rows per import). Columns for <strong>Date</strong>, <strong>Description</strong>, and <strong>Amount</strong> (or <strong>Debit / Credit</strong>) are automatically detected and categorized using your rules.
            </p>
            <div className="import-file-picker">
              <label htmlFor="statement-file-input" className="fs-label">
                Statement File (.csv or .xlsx)
              </label>
              <input
                id="statement-file-input"
                data-testid="statement-file-input"
                type="file"
                accept=".csv,.xlsx"
                className="fs-input"
                onChange={(e) => {
                  setSelectedFile(e.target.files?.[0] || null);
                  setErrorMessage('');
                }}
              />
            </div>
            <div className="import-modal-footer">
              <button type="button" className="fs-btn fs-btn-secondary" onClick={resetAndClose}>
                Cancel
              </button>
              <button
                type="submit"
                className="fs-btn fs-btn-primary"
                disabled={isAnalyzing || !selectedFile}
              >
                <Upload size={15} aria-hidden="true" />
                {isAnalyzing ? 'Analyzing...' : 'Analyze Statement'}
              </button>
            </div>
          </form>
        )}

        {step === 'preview' && (
          <div className="import-preview-body">
            {summary && (
              <div className="import-summary-bar" data-testid="import-preview-summary">
                <span className="import-pill">Parsed: {summary.validCount}</span>
                <span className="import-pill">Auto-Categorized: {summary.autoCategorizedCount}</span>
                <span className="import-pill">Duplicates Flagged: {summary.duplicateCount}</span>
                {summary.truncated && (
                  <span className="import-pill">Capped at 200 rows</span>
                )}
              </div>
            )}

            <div className="import-preview-controls">
              <button type="button" className="fs-btn fs-btn-secondary fs-btn-sm" onClick={handleSelectAll}>
                {checkedIndices.size === previewRows.length ? 'Deselect All' : 'Select All'}
              </button>
              <button
                type="button"
                className="fs-btn fs-btn-secondary fs-btn-sm"
                onClick={handleSelectNonDuplicates}
              >
                Select Non-Duplicates Only
              </button>
              <span className="import-selected-count">
                {checkedIndices.size} of {previewRows.length} selected
              </span>
            </div>

            <div className="import-preview-table-wrap">
              <table className="import-preview-table">
                <thead>
                  <tr>
                    <th scope="col">Import</th>
                    <th scope="col">Date</th>
                    <th scope="col">Description</th>
                    <th scope="col">Type</th>
                    <th scope="col">Amount</th>
                    <th scope="col">Method</th>
                    <th scope="col">Category</th>
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((row, idx) => {
                    const isChecked = checkedIndices.has(idx);
                    return (
                      <tr key={`${row.rowIndex}-${idx}`} className={row.isDuplicate ? 'import-row-duplicate' : ''}>
                        <td>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleRow(idx)}
                            aria-label={`Select row ${idx + 1}: ${row.description}`}
                          />
                        </td>
                        <td className="fs-num">{row.date}</td>
                        <td>
                          <div className="import-desc-cell">
                            <span>{row.description}</span>
                            {row.isDuplicate && (
                              <span className="import-dup-badge" data-testid={`dup-badge-${idx}`}>
                                Potential Duplicate
                              </span>
                            )}
                            {row.matchedRuleName && (
                              <span className="import-rule-badge">Rule: {row.matchedRuleName}</span>
                            )}
                          </div>
                        </td>
                        <td>{row.transactionType === 'T' ? 'Topup' : 'Withdraw'}</td>
                        <td className="fs-num fs-privacy-mask">{formatCurrency(row.transactionValue)}</td>
                        <td>
                          <select
                            aria-label={`Payment method for row ${idx + 1}`}
                            className="fs-select import-inline-select"
                            value={row.paymentMethod}
                            onChange={(e) => handleRowFieldChange(idx, 'paymentMethod', e.target.value)}
                          >
                            {PAYMENT_METHODS.map((pm) => (
                              <option key={pm} value={pm}>
                                {pm}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <select
                            aria-label={`Category for row ${idx + 1}`}
                            className="fs-select import-inline-select"
                            value={row.category}
                            onChange={(e) => handleRowFieldChange(idx, 'category', e.target.value)}
                          >
                            {!categoryNames.includes(row.category) && (
                              <option value={row.category}>{row.category}</option>
                            )}
                            {categoryNames.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="import-modal-footer">
              <button
                type="button"
                className="fs-btn fs-btn-secondary"
                onClick={() => setStep('upload')}
                disabled={isSubmitting}
              >
                Back
              </button>
              <button
                type="button"
                className="fs-btn fs-btn-primary"
                data-testid="commit-import-btn"
                onClick={handleCommit}
                disabled={isSubmitting || checkedIndices.size === 0}
              >
                <CheckCircle2 size={15} aria-hidden="true" />
                {isSubmitting ? 'Importing...' : `Import Selected (${checkedIndices.size})`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default StatementImportModal;
