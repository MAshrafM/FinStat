// frontend/src/pages/accounts/AccountsPage.js
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Landmark, Plus, Edit3, Archive, RotateCcw, Trash2, Star } from 'lucide-react';
import bankAccountService from '../../services/bankAccountService';
import { useAuth } from '../../context/AuthContext';
import ConfirmModal from '../../components/common/ConfirmModal';
import { Loading } from '../../components/ui';
import { useSubmitGuard } from '../../hooks/useSubmitGuard';
import { formatCurrency } from '../../utils/formatters';
import './AccountsPage.css';

const ACCOUNT_TYPES = ['Bank', 'Cash', 'Prepaid', 'EWallet'];

const TYPE_LABELS = {
  Bank: 'Bank Account',
  Cash: 'Cash Wallet',
  Prepaid: 'Prepaid Card',
  EWallet: 'E-Wallet',
};

const BUCKET_LABELS = {
  bank: 'Bank',
  cash: 'Cash',
  prepaid: 'Prepaid & E-Wallet',
};

function emitToast(message, type = 'success') {
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('app:toast', { detail: { message, type } }));
  }
}

const EMPTY_FORM = {
  name: '',
  accountType: 'Bank',
  institution: '',
  last4: '',
  openingBalance: '0',
  isDefault: false,
  notes: '',
};

const AccountsPage = () => {
  const { canModify } = useAuth();
  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [typeFilter, setTypeFilter] = useState('All');
  const [showArchived, setShowArchived] = useState(false);

  const [showModal, setShowModal] = useState(false);
  const [editingAccount, setEditingAccount] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');

  const [pendingAction, setPendingAction] = useState(null); // { type: 'delete'|'archive'|'unarchive', account }
  const [isConfirming, setIsConfirming] = useState(false);

  const submitGuard = useSubmitGuard();

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await bankAccountService.listAccounts({ includeArchived: true });
      setAccounts(list);
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || 'Failed to load bank accounts';
      setError(msg);
      emitToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);

  const summary = useMemo(() => {
    let totalPiastres = 0;
    let bankPiastres = 0;
    let cashPiastres = 0;
    let prepaidPiastres = 0;
    let activeCount = 0;

    for (const acc of accounts) {
      const p = Math.round(Number(acc.currentBalanceInPiastres ?? Math.round((acc.currentBalance || 0) * 100)));
      totalPiastres += p;
      if (acc.legacyBucket === 'bank') bankPiastres += p;
      else if (acc.legacyBucket === 'cash') cashPiastres += p;
      else if (acc.legacyBucket === 'prepaid') prepaidPiastres += p;
      if (!acc.isArchived) activeCount += 1;
    }

    return {
      total: totalPiastres / 100,
      bank: bankPiastres / 100,
      cash: cashPiastres / 100,
      prepaid: prepaidPiastres / 100,
      activeCount,
      archivedCount: accounts.length - activeCount,
    };
  }, [accounts]);

  const visibleAccounts = useMemo(() => {
    return accounts.filter((acc) => {
      if (!showArchived && acc.isArchived) return false;
      if (typeFilter !== 'All' && acc.accountType !== typeFilter) return false;
      return true;
    });
  }, [accounts, showArchived, typeFilter]);

  const openCreateModal = () => {
    setEditingAccount(null);
    setForm(EMPTY_FORM);
    setFormError('');
    setShowModal(true);
  };

  const openEditModal = (account) => {
    setEditingAccount(account);
    setForm({
      name: account.name || '',
      accountType: account.accountType || 'Bank',
      institution: account.institution || '',
      last4: account.last4 || '',
      openingBalance: String(account.currentBalance ?? 0),
      isDefault: Boolean(account.isDefault),
      notes: account.notes || '',
    });
    setFormError('');
    setShowModal(true);
  };

  const closeModal = () => {
    setShowModal(false);
    setEditingAccount(null);
    setFormError('');
  };

  const handleFormSubmit = async (e) => {
    e.preventDefault();
    setFormError('');

    const trimmedName = form.name.trim();
    if (!trimmedName) {
      setFormError('Account name is required.');
      return;
    }
    const trimmedLast4 = (form.last4 || '').trim();
    const requiresLast4 = form.accountType === 'Bank' || form.accountType === 'Prepaid';
    if (requiresLast4 && !/^\d{4}$/.test(trimmedLast4)) {
      setFormError(`Last 4 digits (4 numbers) is required for ${TYPE_LABELS[form.accountType]} accounts.`);
      return;
    }
    if (trimmedLast4 && !/^\d{4}$/.test(trimmedLast4)) {
      setFormError('Last 4 digits must be empty or exactly 4 numbers.');
      return;
    }

    await submitGuard.runWithGuard(async ({ idempotencyKey }) => {
      try {
        if (editingAccount) {
          await bankAccountService.updateAccount(editingAccount._id, {
            name: trimmedName,
            accountType: form.accountType,
            institution: form.institution.trim(),
            last4: form.last4.trim(),
            isDefault: Boolean(form.isDefault),
            notes: form.notes.trim(),
          });
          emitToast(`Updated "${trimmedName}"`);
        } else {
          const parsedOpening = Number(form.openingBalance || 0);
          if (!Number.isFinite(parsedOpening)) {
            setFormError('Opening balance must be a valid number.');
            return;
          }
          await bankAccountService.createAccount(
            {
              name: trimmedName,
              accountType: form.accountType,
              institution: form.institution.trim(),
              last4: form.last4.trim(),
              openingBalance: parsedOpening,
              isDefault: Boolean(form.isDefault),
              notes: form.notes.trim(),
            },
            idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}
          );
          emitToast(`Created "${trimmedName}"`);
        }
        closeModal();
        await loadAccounts();
      } catch (err) {
        const msg = err?.response?.data?.message || err?.message || 'Failed to save account';
        setFormError(msg);
        emitToast(msg, 'error');
      }
    });
  };

  const handleConfirmAction = async () => {
    if (!pendingAction) return;
    setIsConfirming(true);
    try {
      const { type, account } = pendingAction;
      if (type === 'delete') {
        await bankAccountService.deleteAccount(account._id);
        emitToast(`Deleted "${account.name}"`);
      } else if (type === 'archive') {
        await bankAccountService.updateAccount(account._id, { isArchived: true });
        emitToast(`Archived "${account.name}"`);
      } else if (type === 'unarchive') {
        await bankAccountService.updateAccount(account._id, { isArchived: false });
        emitToast(`Restored "${account.name}"`);
      }
      setPendingAction(null);
      await loadAccounts();
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || 'Action failed';
      emitToast(msg, 'error');
      setPendingAction(null);
    } finally {
      setIsConfirming(false);
    }
  };

  if (loading) {
    return (
      <div className="accounts-page">
        <Loading text="Loading accounts..." />
      </div>
    );
  }

  return (
    <main className="accounts-page" data-testid="accounts-page">
      <header className="accounts-header">
        <div className="accounts-title-group">
          <h1 className="accounts-title">
            <Landmark size={22} aria-hidden="true" />
            <span>Accounts &amp; Wallets</span>
          </h1>
          <p className="accounts-subtitle">
            Manage bank accounts, cash wallets, prepaid cards, and e-wallets with exact EGP balance parity.
          </p>
        </div>

        {canModify && (
          <button
            type="button"
            className="fs-btn fs-btn-primary"
            onClick={openCreateModal}
            data-testid="add-account-btn"
          >
            <Plus size={16} aria-hidden="true" />
            <span>Add Account</span>
          </button>
        )}
      </header>

      {error && (
        <div className="accounts-error-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="fs-btn fs-btn-secondary fs-btn-sm" onClick={loadAccounts}>
            Retry
          </button>
        </div>
      )}

      <section className="accounts-kpi-grid" aria-label="Liquid account summary">
        <article className="accounts-kpi-card">
          <span className="accounts-kpi-label">Total Liquid Balance</span>
          <strong className="accounts-kpi-value fs-privacy-mask" data-testid="accounts-total-balance">
            {formatCurrency(summary.total)}
          </strong>
          <span className="accounts-kpi-meta">
            {summary.activeCount} active{summary.archivedCount > 0 ? ` · ${summary.archivedCount} archived` : ''}
          </span>
        </article>

        <article className="accounts-kpi-card">
          <span className="accounts-kpi-label">Bank Accounts</span>
          <strong className="accounts-kpi-value fs-privacy-mask">
            {formatCurrency(summary.bank)}
          </strong>
          <span className="accounts-kpi-meta">Checking &amp; Savings</span>
        </article>

        <article className="accounts-kpi-card">
          <span className="accounts-kpi-label">Cash &amp; Prepaid / E-Wallets</span>
          <strong className="accounts-kpi-value fs-privacy-mask">
            {formatCurrency(summary.cash + summary.prepaid)}
          </strong>
          <span className="accounts-kpi-meta">
            Cash: <span className="fs-privacy-mask">{formatCurrency(summary.cash)}</span> · Prepaid/E-Wallet:{' '}
            <span className="fs-privacy-mask">{formatCurrency(summary.prepaid)}</span>
          </span>
        </article>
      </section>

      <section className="accounts-toolbar" aria-label="Filter accounts">
        <div className="accounts-filter-chips" role="group" aria-label="Filter by account type">
          {['All', ...ACCOUNT_TYPES].map((type) => (
            <button
              key={type}
              type="button"
              className={`fs-btn fs-btn-sm ${typeFilter === type ? 'fs-btn-primary' : 'fs-btn-secondary'}`}
              onClick={() => setTypeFilter(type)}
            >
              {type === 'All' ? 'All Types' : TYPE_LABELS[type]}
            </button>
          ))}
        </div>

        <label className="accounts-archived-toggle">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
          />
          <span>Show archived ({summary.archivedCount})</span>
        </label>
      </section>

      {visibleAccounts.length === 0 ? (
        <div className="accounts-empty-state">
          <p>No accounts match the selected filter.</p>
          {canModify && (
            <button type="button" className="fs-btn fs-btn-primary" onClick={openCreateModal}>
              <Plus size={16} aria-hidden="true" />
              <span>Add Your First Account</span>
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Desktop Dense Table */}
          <div className="accounts-table-wrap">
            <table className="accounts-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Type</th>
                  <th>Bucket</th>
                  <th>Institution</th>
                  <th className="accounts-num-col">Balance (EGP)</th>
                  <th>Status</th>
                  {canModify && <th className="accounts-actions-col">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {visibleAccounts.map((acc) => (
                  <tr key={acc._id} className={acc.isArchived ? 'accounts-row-archived' : ''}>
                    <td>
                      <div className="accounts-name-cell">
                        <span className="accounts-name">{acc.name}</span>
                        {acc.last4 ? <span className="accounts-last4">•••• {acc.last4}</span> : null}
                      </div>
                    </td>
                    <td>
                      <span className="accounts-chip">{TYPE_LABELS[acc.accountType] || acc.accountType}</span>
                    </td>
                    <td>{BUCKET_LABELS[acc.legacyBucket] || acc.legacyBucket}</td>
                    <td>{acc.institution || '—'}</td>
                    <td className="accounts-num-col accounts-mono fs-privacy-mask">
                      {formatCurrency(acc.currentBalance || 0)}
                    </td>
                    <td>
                      <div className="accounts-status-badges">
                        {acc.isDefault && (
                          <span className="accounts-chip">
                            <Star size={12} aria-hidden="true" />
                            <span>Default</span>
                          </span>
                        )}
                        {acc.isArchived && <span className="accounts-chip">Archived</span>}
                        {!acc.isDefault && !acc.isArchived && <span className="accounts-muted">Active</span>}
                      </div>
                    </td>
                    {canModify && (
                      <td className="accounts-actions-col">
                        <div className="accounts-action-row">
                          <button
                            type="button"
                            className="fs-btn fs-btn-secondary fs-btn-sm"
                            onClick={() => openEditModal(acc)}
                            aria-label={`Edit ${acc.name}`}
                          >
                            <Edit3 size={14} aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                          {acc.isArchived ? (
                            <button
                              type="button"
                              className="fs-btn fs-btn-secondary fs-btn-sm"
                              onClick={() => setPendingAction({ type: 'unarchive', account: acc })}
                              aria-label={`Restore ${acc.name}`}
                            >
                              <RotateCcw size={14} aria-hidden="true" />
                              <span>Restore</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="fs-btn fs-btn-secondary fs-btn-sm"
                              onClick={() => setPendingAction({ type: 'archive', account: acc })}
                              aria-label={`Archive ${acc.name}`}
                            >
                              <Archive size={14} aria-hidden="true" />
                              <span>Archive</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="fs-btn fs-btn-danger fs-btn-sm"
                            onClick={() => setPendingAction({ type: 'delete', account: acc })}
                            aria-label={`Delete ${acc.name}`}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile D19 Stacked Cards (<=768px) */}
          <div className="accounts-mobile-list">
            {visibleAccounts.map((acc) => (
              <article key={acc._id} className="accounts-mobile-card">
                <div className="accounts-mobile-card-head">
                  <div>
                    <h2 className="accounts-name">{acc.name}</h2>
                    <span className="accounts-muted">
                      {TYPE_LABELS[acc.accountType] || acc.accountType}
                      {acc.institution ? ` · ${acc.institution}` : ''}
                      {acc.last4 ? ` · •••• ${acc.last4}` : ''}
                    </span>
                  </div>
                  <strong className="accounts-mono fs-privacy-mask">
                    {formatCurrency(acc.currentBalance || 0)}
                  </strong>
                </div>

                <div className="accounts-mobile-card-meta">
                  <span className="accounts-chip">{BUCKET_LABELS[acc.legacyBucket] || acc.legacyBucket}</span>
                  {acc.isDefault && <span className="accounts-chip">Default</span>}
                  {acc.isArchived && <span className="accounts-chip">Archived</span>}
                </div>

                {canModify && (
                  <div className="accounts-mobile-card-actions">
                    <button
                      type="button"
                      className="fs-btn fs-btn-secondary fs-btn-sm"
                      onClick={() => openEditModal(acc)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="fs-btn fs-btn-secondary fs-btn-sm"
                      onClick={() =>
                        setPendingAction({
                          type: acc.isArchived ? 'unarchive' : 'archive',
                          account: acc,
                        })
                      }
                    >
                      {acc.isArchived ? 'Restore' : 'Archive'}
                    </button>
                    <button
                      type="button"
                      className="fs-btn fs-btn-danger fs-btn-sm"
                      onClick={() => setPendingAction({ type: 'delete', account: acc })}
                    >
                      Delete
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        </>
      )}

      {showModal && (
        <div
          className="accounts-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="account-modal-title"
        >
          <div className="accounts-modal-card">
            <h2 id="account-modal-title" className="accounts-modal-title">
              {editingAccount ? 'Edit Account' : 'Add Account'}
            </h2>

            {formError && (
              <div className="accounts-form-error" role="alert">
                {formError}
              </div>
            )}

            <form onSubmit={handleFormSubmit} className="accounts-form">
              <div className="accounts-field">
                <label htmlFor="acc-name">Account Name</label>
                <input
                  id="acc-name"
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="e.g. CIB Checking, NBE Savings, Telda, Vodafone Cash"
                  maxLength={100}
                  required
                />
              </div>

              <div className="accounts-field-row">
                <div className="accounts-field">
                  <label htmlFor="acc-type">Account Type</label>
                  <select
                    id="acc-type"
                    value={form.accountType}
                    onChange={(e) => setForm((f) => ({ ...f, accountType: e.target.value }))}
                  >
                    {ACCOUNT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="accounts-field">
                  <label htmlFor="acc-last4">
                    {form.accountType === 'Bank' || form.accountType === 'Prepaid'
                      ? 'Card Last 4 Digits (Required)'
                      : 'Last 4 Digits (Optional — e.g. wallet phone last 4)'}
                  </label>
                  <input
                    id="acc-last4"
                    type="text"
                    inputMode="numeric"
                    value={form.last4}
                    onChange={(e) => setForm((f) => ({ ...f, last4: e.target.value }))}
                    placeholder="1234"
                    maxLength={4}
                    required={form.accountType === 'Bank' || form.accountType === 'Prepaid'}
                  />
                </div>
              </div>

              <div className="accounts-field-row">
                <div className="accounts-field">
                  <label htmlFor="acc-institution">Institution / Provider</label>
                  <input
                    id="acc-institution"
                    type="text"
                    value={form.institution}
                    onChange={(e) => setForm((f) => ({ ...f, institution: e.target.value }))}
                    placeholder="e.g. CIB, NBE, Telda, Vodafone"
                    maxLength={100}
                  />
                </div>

                {!editingAccount && (
                  <div className="accounts-field">
                    <label htmlFor="acc-opening">Opening Balance (EGP)</label>
                    <input
                      id="acc-opening"
                      type="number"
                      step="0.01"
                      value={form.openingBalance}
                      onChange={(e) => setForm((f) => ({ ...f, openingBalance: e.target.value }))}
                    />
                  </div>
                )}
              </div>

              <div className="accounts-field">
                <label htmlFor="acc-notes">Notes (Optional)</label>
                <input
                  id="acc-notes"
                  type="text"
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  maxLength={500}
                />
              </div>

              <label className="accounts-checkbox-field">
                <input
                  type="checkbox"
                  checked={form.isDefault}
                  onChange={(e) => setForm((f) => ({ ...f, isDefault: e.target.checked }))}
                />
                <span>Set as default account for this bucket</span>
              </label>

              <div className="accounts-modal-actions">
                <button
                  type="button"
                  className="fs-btn fs-btn-secondary"
                  onClick={closeModal}
                  disabled={submitGuard.isSubmitting}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="fs-btn fs-btn-primary"
                  disabled={submitGuard.isSubmitting}
                >
                  {submitGuard.isSubmitting
                    ? 'Saving...'
                    : editingAccount
                      ? 'Save Changes'
                      : 'Create Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={Boolean(pendingAction)}
        title={
          pendingAction?.type === 'delete'
            ? `Delete "${pendingAction.account.name}"?`
            : pendingAction?.type === 'archive'
              ? `Archive "${pendingAction.account.name}"?`
              : `Restore "${pendingAction?.account?.name || ''}"?`
        }
        message={
          pendingAction?.type === 'delete'
            ? 'Accounts can only be deleted when their balance is 0 EGP and another default exists for the bucket. Otherwise, archive the account instead.'
            : pendingAction?.type === 'archive'
              ? 'Archived accounts are hidden from new transaction pickers while retaining their historical balance in totals.'
              : 'This account will become active again in transaction pickers.'
        }
        confirmText={
          pendingAction?.type === 'delete'
            ? 'Delete Account'
            : pendingAction?.type === 'archive'
              ? 'Archive Account'
              : 'Restore Account'
        }
        variant={pendingAction?.type === 'delete' ? 'danger' : 'primary'}
        isLoading={isConfirming}
        onConfirm={handleConfirmAction}
        onCancel={() => setPendingAction(null)}
      />
    </main>
  );
};

export default AccountsPage;
