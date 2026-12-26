// frontend/src/pages/expenditure/SmsQuickLogModal.js
import React, { useState, useEffect } from 'react';
import Modal from '../../components/Modal';
import { EXPENDITURE_CATEGORIES } from '../../constants/categories';
import { formatCurrency } from '../../utils/formatters';
import { approvePendingSms, dismissPendingSms } from '../../services/smsIngestService';
import useSubmitGuard from '../../hooks/useSubmitGuard';
import './SmsQuickLogModal.css';

const toIsoDate = (dateVal) => {
  if (!dateVal) return new Date().toISOString().slice(0, 10);
  const d = new Date(dateVal);
  return Number.isNaN(d.getTime()) ? new Date().toISOString().slice(0, 10) : d.toISOString().slice(0, 10);
};

const SmsQuickLogModal = ({
  isOpen,
  onClose,
  item,
  accounts = [],
  creditCards = [],
  onCompleted,
}) => {
  const { isSubmitting, runWithGuard } = useSubmitGuard();
  const [targetType, setTargetType] = useState('Expenditure');
  const [transactionType, setTransactionType] = useState('W');
  const [creditCardId, setCreditCardId] = useState('');
  const [cardTxType, setCardTxType] = useState('Purchase');
  const [createExpenditure, setCreateExpenditure] = useState(true);
  const [installmentMonths, setInstallmentMonths] = useState('6');
  const [bankAccountId, setBankAccountId] = useState('');
  const [toBankAccountId, setToBankAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [category, setCategory] = useState(EXPENDITURE_CATEGORIES[0]?.name || 'Other');
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!item) return;
    const parsed = item.parsed || {};
    const isCard = item.matchedTargetType === 'CreditCard' || parsed.accountTypeHint === 'CreditCard';

    setTargetType(isCard ? 'CreditCard' : 'Expenditure');
    setTransactionType(parsed.direction === 'credit' ? 'T' : 'W');

    const matchedCardId =
      item.matchedCreditCardId?._id ||
      (typeof item.matchedCreditCardId === 'string' ? item.matchedCreditCardId : '') ||
      creditCards[0]?._id ||
      '';
    setCreditCardId(matchedCardId);
    setCardTxType('Purchase');
    setCreateExpenditure(true);
    setInstallmentMonths('6');

    const matchedAccId =
      item.matchedBankAccountId?._id ||
      (typeof item.matchedBankAccountId === 'string' ? item.matchedBankAccountId : '') ||
      accounts.find((a) => !a.isArchived)?._id ||
      '';
    setBankAccountId(matchedAccId);

    const altAcc = accounts.find((a) => !a.isArchived && String(a._id) !== String(matchedAccId));
    setToBankAccountId(altAcc?._id || '');

    setAmount(parsed.amount !== undefined && parsed.amount !== null ? String(parsed.amount) : '');
    setDate(toIsoDate(parsed.transactionDate || item.createdAt));
    setCategory(item.suggestedCategory || EXPENDITURE_CATEGORIES[0]?.name || 'Other');
    setDescription(parsed.merchant || 'Mobile SMS Transaction');

    const feeEgp = (parsed.serviceFeeInPiastres || 0) / 100;
    setNotes(feeEgp > 0 ? `Service fee: ${feeEgp} EGP` : '');
    setError('');
  }, [item, accounts, creditCards]);

  if (!item) return null;

  const parsed = item.parsed || {};
  const serviceFeeEgp = (parsed.serviceFeeInPiastres || 0) / 100;
  const activeAccounts = accounts.filter((a) => !a.isArchived);

  const handleApplyFeeToAmount = () => {
    const base = Number(parsed.amount || 0);
    if (base > 0 && serviceFeeEgp > 0) {
      setAmount(String(Number((base + serviceFeeEgp).toFixed(2))));
    }
  };

  const handleApprove = async (e) => {
    e.preventDefault();
    setError('');

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('Amount must be greater than 0.');
      return;
    }
    if (!description.trim()) {
      setError('Description is required.');
      return;
    }
    if (targetType === 'CreditCard' && !creditCardId) {
      setError('Please select a credit card.');
      return;
    }
    if (targetType === 'Expenditure' && transactionType === 'na') {
      if (!bankAccountId || !toBankAccountId || bankAccountId === toBankAccountId) {
        setError('Please choose two different accounts for a transfer.');
        return;
      }
    }

    const payload =
      targetType === 'CreditCard'
        ? {
            targetType: 'CreditCard',
            creditCardId,
            cardTxType,
            createExpenditure,
            ...(cardTxType === 'Installment'
              ? { installmentMonths: Math.max(1, parseInt(installmentMonths, 10) || 6) }
              : {}),
            amount: parsedAmount,
            date,
            description: description.trim(),
            category,
            notes: notes.trim(),
          }
        : {
            targetType: 'Expenditure',
            transactionType,
            bankAccountId: bankAccountId || undefined,
            ...(transactionType === 'na' ? { toBankAccountId } : {}),
            amount: parsedAmount,
            date,
            description: description.trim(),
            category,
            notes: notes.trim(),
          };

    try {
      await runWithGuard(async () => {
        await approvePendingSms(item._id, payload);
        onCompleted?.('approved', item._id);
        onClose();
      });
    } catch (err) {
      setError(err?.response?.data?.msg || err?.response?.data?.message || 'Failed to log SMS transaction.');
    }
  };

  const handleDismiss = async () => {
    setError('');
    try {
      await runWithGuard(async () => {
        await dismissPendingSms(item._id);
        onCompleted?.('dismissed', item._id);
        onClose();
      });
    } catch (err) {
      setError(err?.response?.data?.msg || err?.response?.data?.message || 'Failed to dismiss SMS item.');
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Quick-Log Captured SMS">
      <form onSubmit={handleApprove} className="fs-sms-modal-form" data-testid="sms-quick-log-form">
        <div className="fs-sms-meta-banner">
          <div className="fs-sms-meta-row">
            <span className="fs-sms-meta-chip">{(parsed.provider || 'sms').toUpperCase()}</span>
            {parsed.last4 && <span className="fs-sms-meta-chip">•••• {parsed.last4}</span>}
            {parsed.availableBalance !== null && parsed.availableBalance !== undefined && (
              <span className="fs-sms-meta-chip">
                Avail: <span className="fs-privacy-mask">{formatCurrency(parsed.availableBalance)}</span>
              </span>
            )}
          </div>
          {serviceFeeEgp > 0 && (
            <div className="fs-sms-fee-notice">
              <span>
                Parsed service fee: <strong>{formatCurrency(serviceFeeEgp)}</strong> (total with fee:{' '}
                <strong>{formatCurrency((parsed.amount || 0) + serviceFeeEgp)}</strong>)
              </span>
              <button
                type="button"
                className="fs-btn fs-btn-secondary"
                onClick={handleApplyFeeToAmount}
              >
                Use Total ({((parsed.amount || 0) + serviceFeeEgp).toFixed(2)})
              </button>
            </div>
          )}
        </div>

        {error && (
          <div className="fs-sms-form-error" role="alert">
            {error}
          </div>
        )}

        <div className="fs-sms-field-grid">
          <div className="fs-sms-field">
            <label htmlFor="sms-ql-target">Destination</label>
            <select
              id="sms-ql-target"
              value={targetType}
              onChange={(e) => setTargetType(e.target.value)}
            >
              <option value="Expenditure">Bank / Cash / Prepaid / E-Wallet</option>
              <option value="CreditCard">Credit Card</option>
            </select>
          </div>

          {targetType === 'CreditCard' ? (
            <div className="fs-sms-field">
              <label htmlFor="sms-ql-card">Credit Card</label>
              <select
                id="sms-ql-card"
                value={creditCardId}
                onChange={(e) => setCreditCardId(e.target.value)}
                required
              >
                <option value="">Select credit card</option>
                {creditCards.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.name} ({c.bank}{c.last4 ? ` •••• ${c.last4}` : ''})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="fs-sms-field">
              <label htmlFor="sms-ql-txtype">Transaction Type</label>
              <select
                id="sms-ql-txtype"
                value={transactionType}
                onChange={(e) => setTransactionType(e.target.value)}
              >
                <option value="W">Withdraw / Expense (W)</option>
                <option value="T">Deposit / Income (T)</option>
                <option value="na">Account-to-Account Transfer</option>
                <option value="S">Saving / Investment (S)</option>
              </select>
            </div>
          )}
        </div>

        {targetType === 'CreditCard' ? (
          <div className="fs-sms-field-grid">
            <div className="fs-sms-field">
              <label htmlFor="sms-ql-card-type">Card Transaction Type</label>
              <select
                id="sms-ql-card-type"
                value={cardTxType}
                onChange={(e) => setCardTxType(e.target.value)}
              >
                <option value="Purchase">Purchase</option>
                <option value="Installment">Installment</option>
              </select>
            </div>
            {cardTxType === 'Installment' && (
              <div className="fs-sms-field">
                <label htmlFor="sms-ql-months">Installment Months</label>
                <input
                  id="sms-ql-months"
                  type="number"
                  min="2"
                  max="120"
                  value={installmentMonths}
                  onChange={(e) => setInstallmentMonths(e.target.value)}
                />
              </div>
            )}
          </div>
        ) : (
          <div className="fs-sms-field-grid">
            <div className="fs-sms-field">
              <label htmlFor="sms-ql-account">
                {transactionType === 'na' ? 'From Account' : 'Account'}
              </label>
              <select
                id="sms-ql-account"
                value={bankAccountId}
                onChange={(e) => setBankAccountId(e.target.value)}
              >
                <option value="">Default account</option>
                {activeAccounts.map((acc) => (
                  <option key={acc._id} value={acc._id}>
                    {acc.name} ({acc.accountType}{acc.last4 ? ` •••• ${acc.last4}` : ''})
                  </option>
                ))}
              </select>
            </div>

            {transactionType === 'na' && (
              <div className="fs-sms-field">
                <label htmlFor="sms-ql-to-account">To Account</label>
                <select
                  id="sms-ql-to-account"
                  value={toBankAccountId}
                  onChange={(e) => setToBankAccountId(e.target.value)}
                  required
                >
                  <option value="">Select destination account</option>
                  {activeAccounts.map((acc) => (
                    <option key={acc._id} value={acc._id}>
                      {acc.name} ({acc.accountType}{acc.last4 ? ` •••• ${acc.last4}` : ''})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        {targetType === 'CreditCard' && (
          <label className="fs-sms-checkbox-row" htmlFor="sms-ql-create-exp">
            <input
              id="sms-ql-create-exp"
              type="checkbox"
              checked={createExpenditure}
              onChange={(e) => setCreateExpenditure(e.target.checked)}
            />
            <span>Also record in Expenditure Analytics (unsettled — zero Bank deduction until card settlement)</span>
          </label>
        )}

        <div className="fs-sms-field-grid">
          <div className="fs-sms-field">
            <label htmlFor="sms-ql-amount">Amount (EGP)</label>
            <input
              id="sms-ql-amount"
              type="number"
              step="0.01"
              min="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          </div>

          <div className="fs-sms-field">
            <label htmlFor="sms-ql-date">Date</label>
            <input
              id="sms-ql-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </div>
        </div>

        <div className="fs-sms-field">
          <label htmlFor="sms-ql-category">Category</label>
          <select
            id="sms-ql-category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            required
          >
            {EXPENDITURE_CATEGORIES.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="fs-sms-field">
          <label htmlFor="sms-ql-description">Merchant / Description</label>
          <input
            id="sms-ql-description"
            type="text"
            maxLength={200}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
          />
        </div>

        <div className="fs-sms-field">
          <label htmlFor="sms-ql-notes">Notes (Optional)</label>
          <input
            id="sms-ql-notes"
            type="text"
            maxLength={300}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional extra details"
          />
        </div>

        <div className="fs-sms-modal-actions">
          <button
            type="button"
            className="fs-btn fs-btn-secondary"
            onClick={handleDismiss}
            disabled={isSubmitting}
            data-testid="sms-ql-dismiss-btn"
          >
            Dismiss
          </button>
          <button
            type="submit"
            className="fs-btn fs-btn-primary"
            disabled={isSubmitting}
            data-testid="sms-ql-approve-btn"
          >
            {isSubmitting ? 'Logging...' : 'Approve & Log'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default SmsQuickLogModal;
