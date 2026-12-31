// frontend/src/pages/expenditure/SmsInboxPage.js
import React, { useState, useEffect, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Smartphone, Settings, CheckCircle, XCircle, RefreshCw } from 'lucide-react';
import ExpenditureSubNav from './ExpenditureSubNav';
import SmsQuickLogModal from './SmsQuickLogModal';
import { Loading } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { formatCurrency, formatDate } from '../../utils/formatters';
import smsIngestService from '../../services/smsIngestService';
import bankAccountService from '../../services/bankAccountService';
import { getCards } from '../../services/creditCardService';
import './SmsInboxPage.css';

const STATUS_TABS = [
  { key: 'pending', label: 'Pending' },
  { key: 'approved', label: 'Approved' },
  { key: 'dismissed', label: 'Dismissed' },
];

const SmsInboxPage = () => {
  const { canModify } = useAuth();
  const { addToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const reviewParamId = searchParams.get('review');

  const [statusFilter, setStatusFilter] = useState('pending');
  const [items, setItems] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [creditCards, setCreditCards] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedItem, setSelectedItem] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [pendingRes, accList, cardList] = await Promise.all([
        smsIngestService.listPendingSms({ status: statusFilter, limit: 50 }, { suppressToast: true }),
        bankAccountService.listAccounts({ includeArchived: false }).catch(() => []),
        getCards({ suppressToast: true }).catch(() => []),
      ]);
      const list = Array.isArray(pendingRes?.items) ? pendingRes.items : [];
      setItems(list);
      setAccounts(Array.isArray(accList) ? accList : []);
      setCreditCards(Array.isArray(cardList) ? cardList : []);
    } catch (err) {
      addToast(err?.response?.data?.msg || 'Failed to load SMS Inbox', 'error');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, addToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Auto-open Quick-Log modal when landing via MacroDroid deep-link (?review=<id>)
  useEffect(() => {
    if (!reviewParamId || items.length === 0) return;
    const found = items.find((i) => String(i._id) === String(reviewParamId) && i.status === 'pending');
    if (found) {
      setSelectedItem(found);
    }
  }, [reviewParamId, items]);

  const handleCloseModal = () => {
    setSelectedItem(null);
    if (reviewParamId) {
      const next = new URLSearchParams(searchParams);
      next.delete('review');
      setSearchParams(next, { replace: true });
    }
  };

  const handleCompleted = (action) => {
    addToast(
      action === 'approved' ? 'Transaction logged successfully!' : 'SMS item dismissed.',
      'success'
    );
    loadData();
  };

  const handleQuickDismiss = async (item) => {
    try {
      await smsIngestService.dismissPendingSms(item._id);
      addToast('SMS item dismissed.', 'success');
      loadData();
    } catch (err) {
      addToast(err?.response?.data?.msg || 'Failed to dismiss item', 'error');
    }
  };

  return (
    <div className="page-container fs-sms-inbox-page" data-testid="sms-inbox-page">
      <ExpenditureSubNav />

      <div className="page-header">
        <div>
          <h1>Mobile SMS Inbox</h1>
          <p className="fs-sms-inbox-subtitle">
            Review and log captured bank SMS &amp; Android app notifications. Raw message text is cleared automatically after review.
          </p>
        </div>
        <div className="page-header-actions">
          <button
            type="button"
            className="fs-btn fs-btn-secondary"
            onClick={loadData}
            aria-label="Refresh SMS Inbox"
          >
            <RefreshCw size={15} aria-hidden="true" /> Refresh
          </button>
          <Link to="/settings" className="fs-btn fs-btn-secondary">
            <Settings size={15} aria-hidden="true" /> Mobile Setup
          </Link>
        </div>
      </div>

      <div className="fs-sms-tabs" role="tablist" aria-label="SMS Inbox status filter">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={statusFilter === tab.key}
            className={`fs-btn ${statusFilter === tab.key ? 'fs-btn-primary' : 'fs-btn-secondary'}`}
            onClick={() => setStatusFilter(tab.key)}
            data-testid={`sms-tab-${tab.key}`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading ? (
        <Loading variant="table" rows={4} text="Loading captured SMS..." />
      ) : items.length === 0 ? (
        <div className="fs-sms-empty" data-testid="sms-inbox-empty">
          <Smartphone size={28} aria-hidden="true" />
          <h2>No {statusFilter} SMS items</h2>
          <p>
            Configure MacroDroid on your Android phone in <Link to="/settings">Settings → Mobile SMS Capture</Link> to forward bank SMS and app notifications here automatically.
          </p>
        </div>
      ) : (
        <div className="fs-sms-list" data-testid="sms-inbox-list">
          {items.map((item) => {
            const p = item.parsed || {};
            const matchedLabel =
              item.matchedTargetType === 'CreditCard'
                ? `Card: ${item.matchedCreditCardId?.name || 'Matched Credit Card'}${p.last4 ? ` •••• ${p.last4}` : ''}`
                : item.matchedTargetType === 'BankAccount'
                ? `Account: ${item.matchedBankAccountId?.name || 'Matched Account'}${p.last4 ? ` •••• ${p.last4}` : ''}`
                : p.last4
                ? `Unmatched •••• ${p.last4}`
                : 'Select account in Quick-Log';

            return (
              <article
                key={item._id}
                className="fs-sms-card"
                data-testid={`sms-item-${item._id}`}
              >
                <div className="fs-sms-card-main">
                  <div className="fs-sms-card-top">
                    <span className="fs-sms-card-merchant">{p.merchant || 'Bank Transaction'}</span>
                    <span className="fs-sms-card-amount fs-num fs-privacy-mask">
                      {formatCurrency(p.amount || 0)}
                    </span>
                  </div>
                  <div className="fs-sms-card-meta">
                    <span className="fs-sms-chip">{(p.provider || 'sms').toUpperCase()}</span>
                    <span className="fs-sms-chip">{matchedLabel}</span>
                    {item.suggestedCategory && (
                      <span className="fs-sms-chip">Category: {item.suggestedCategory}</span>
                    )}
                    {item.status === 'approved' && (
                      <span className="fs-sms-chip">
                        {item.loggedTargetType === 'CreditCard'
                          ? 'Logged to Credit Card'
                          : 'Logged to Expenditure'}
                      </span>
                    )}
                    {item.status === 'dismissed' && (
                      <span className="fs-sms-chip">Dismissed</span>
                    )}
                    <span className="fs-sms-card-date">
                      {formatDate(p.transactionDate || item.createdAt)}
                      {item.reviewedAt ? ` · Reviewed ${formatDate(item.reviewedAt)}` : ''}
                    </span>
                  </div>
                </div>

                {item.status === 'pending' && canModify && (
                  <div className="fs-sms-card-actions">
                    <button
                      type="button"
                      className="fs-btn fs-btn-primary"
                      onClick={() => setSelectedItem(item)}
                      data-testid={`sms-review-btn-${item._id}`}
                    >
                      <CheckCircle size={15} aria-hidden="true" /> Review &amp; Log
                    </button>
                    <button
                      type="button"
                      className="fs-btn fs-btn-secondary"
                      onClick={() => handleQuickDismiss(item)}
                      data-testid={`sms-dismiss-btn-${item._id}`}
                    >
                      <XCircle size={15} aria-hidden="true" /> Dismiss
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <SmsQuickLogModal
        isOpen={Boolean(selectedItem)}
        onClose={handleCloseModal}
        item={selectedItem}
        accounts={accounts}
        creditCards={creditCards}
        onCompleted={handleCompleted}
      />
    </div>
  );
};

export default SmsInboxPage;
