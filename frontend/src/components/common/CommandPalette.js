// frontend/src/components/common/CommandPalette.js
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, CornerDownLeft, X } from 'lucide-react';
import { useAuth, useCanModify } from '../../context/AuthContext';
import { getExpenditures } from '../../services/expenditureService';
import { formatCurrency } from '../../utils/formatters';
import './CommandPalette.css';

const ROUTE_CATALOG = [
  { id: 'dashboard', group: 'Navigation', label: 'Dashboard', keywords: 'home overview net worth', path: '/dashboard' },
  { id: 'goals', group: 'Navigation', label: 'Financial Goals', keywords: 'savings target emergency fund milestone', path: '/goals' },
  { id: 'portfolio', group: 'Navigation', label: 'Portfolio', keywords: 'investments stocks assets', path: '/portfolio' },
  { id: 'rebalancing', group: 'Navigation', label: 'Portfolio Rebalancing', keywords: 'weights allocation target', path: '/portfolio/rebalancing' },
  { id: 'expenditures', group: 'Navigation', label: 'Expenditure Log', keywords: 'spending transactions csv import', path: '/expenditures' },
  { id: 'budgets', group: 'Navigation', label: 'Budget Tracker', keywords: 'limits monthly budget', path: '/expenditures/budgets' },
  { id: 'bills', group: 'Navigation', label: 'Recurring Bills', keywords: 'subscriptions due dates', path: '/expenditures/bills' },
  { id: 'rules', group: 'Navigation', label: 'Auto-Categorization Rules', keywords: 'rules tagging', path: '/expenditures/rules' },
  { id: 'credit-cards', group: 'Navigation', label: 'Credit Cards & Debt', keywords: 'cards statements payoff', path: '/credit-cards' },
  { id: 'statements', group: 'Navigation', label: 'Credit Card Statements', keywords: 'billing cycle due', path: '/credit-cards/statements' },
  { id: 'lending', group: 'Navigation', label: 'Lending Tracker', keywords: 'loans receivables p2p', path: '/lending' },
  { id: 'salary-profiles', group: 'Navigation', label: 'Salary Profile', keywords: 'income payroll base', path: '/salary/profiles' },
  { id: 'paychecks', group: 'Navigation', label: 'Paycheck Log', keywords: 'salary history payslip', path: '/salary/paychecks' },
  { id: 'payroll-analytics', group: 'Navigation', label: 'Payroll Analytics', keywords: 'calendar fiscal year', path: '/analysis/payroll' },
  { id: 'tax-simulator', group: 'Navigation', label: 'Tax Simulator', keywords: 'what if brackets', path: '/salary/simulator' },
  { id: 'payroll-rules', group: 'Navigation', label: 'Payroll Rules Hub', keywords: 'social insurance tax brackets', path: '/salary/rules' },
  { id: 'trades', group: 'Navigation', label: 'Stock Trading', keywords: 'egx equities buy sell', path: '/trades' },
  { id: 'mutual-funds', group: 'Navigation', label: 'Mutual Funds', keywords: 'funds nav', path: '/mutual-funds' },
  { id: 'gold-wallet', group: 'Navigation', label: 'Gold Wallet', keywords: '24k 21k bullion', path: '/gold-wallet' },
  { id: 'certificates', group: 'Navigation', label: 'Bank Certificates', keywords: 'cd fixed income interest', path: '/certificates' },
  { id: 'currency', group: 'Navigation', label: 'Foreign Currency', keywords: 'forex usd eur cib', path: '/currency' },
  { id: 'real-estate', group: 'Navigation', label: 'Real Estate', keywords: 'property rent roi', path: '/real-estate' },
  { id: 'purchasing-power', group: 'Navigation', label: 'Purchasing Power', keywords: 'gold usd inflation', path: '/analytics/purchasing-power' },
  { id: 'financial-report', group: 'Navigation', label: 'Comprehensive Financial Report', keywords: 'pdf print audit', path: '/reports/financial' },
  { id: 'tax-summary', group: 'Navigation', label: 'Tax Year-End Summary', keywords: 'egypt law 175 annual statement', path: '/reports/tax-summary' },
  { id: 'settings', group: 'Navigation', label: 'Settings', keywords: 'theme privacy cost basis', path: '/settings' },
  { id: 'security', group: 'Navigation', label: 'Security & 2FA', keywords: 'totp password audit', path: '/security' },
  { id: 'admin', group: 'Admin', label: 'Admin Users', keywords: 'manage viewers roles', path: '/admin', roles: ['admin', 'manager'] },
  { id: 'admin-backup', group: 'Admin', label: 'Database Backup', keywords: 'export import ejson', path: '/admin/backup', roles: ['admin'] },
  { id: 'new-exp', group: 'Quick Actions', label: 'Log New Expenditure', keywords: 'add expense spend', path: '/expenditures/new', requiresWrite: true },
  { id: 'new-paycheck', group: 'Quick Actions', label: 'Log New Paycheck', keywords: 'add salary paycheck', path: '/salary/paychecks/new', requiresWrite: true },
  { id: 'new-trade', group: 'Quick Actions', label: 'Log New Stock Trade', keywords: 'buy sell stock', path: '/trades/add', requiresWrite: true },
  { id: 'new-cert', group: 'Quick Actions', label: 'Add Bank Certificate', keywords: 'new cd deposit', path: '/certificates/new', requiresWrite: true },
];

const CommandPalette = ({ isOpen, onClose }) => {
  const navigate = useNavigate();
  const { role } = useAuth();
  const { canModify } = useCanModify();

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [expMatches, setExpMatches] = useState([]);
  const [isSearching, setIsSearching] = useState(false);

  const inputRef = useRef(null);
  const previousFocusRef = useRef(null);

  // Capture & restore focus on open/close (NFR2)
  useEffect(() => {
    if (isOpen) {
      previousFocusRef.current = document.activeElement;
      setQuery('');
      setActiveIndex(0);
      setExpMatches([]);
      setTimeout(() => {
        inputRef.current?.focus();
      }, 0);
    } else if (previousFocusRef.current && typeof previousFocusRef.current.focus === 'function') {
      previousFocusRef.current.focus();
      previousFocusRef.current = null;
    }
  }, [isOpen]);

  // Debounced live expenditure search when query >= 2 chars
  useEffect(() => {
    if (!isOpen) return undefined;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setExpMatches([]);
      setIsSearching(false);
      return undefined;
    }

    let isMounted = true;
    const controller = new AbortController();
    setIsSearching(true);

    const timer = setTimeout(() => {
      Promise.resolve(
        getExpenditures(1, 5, { search: trimmed }, { suppressToast: true, signal: controller.signal })
      )
        .then((res) => {
          if (!isMounted) return;
          const list = Array.isArray(res?.data) ? res.data : [];
          setExpMatches(list);
        })
        .catch(() => {
          if (!isMounted) return;
          setExpMatches([]);
        })
        .finally(() => {
          if (isMounted) setIsSearching(false);
        });
    }, 250);

    return () => {
      isMounted = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, query]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const baseItems = ROUTE_CATALOG.filter((item) => {
      if (item.requiresWrite && !canModify) return false;
      if (item.roles && !item.roles.includes(role)) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q) ||
        item.path.toLowerCase().includes(q)
      );
    });

    const recordItems = expMatches.map((exp) => ({
      id: `exp-${exp._id}`,
      group: 'Matching Expenditures',
      label: exp.description || 'Expenditure',
      subtitle: exp.date ? new Date(exp.date).toISOString().slice(0, 10) : '',
      amount: exp.transactionValue,
      path: '/expenditures',
    }));

    return [...baseItems.slice(0, 10), ...recordItems];
  }, [query, canModify, role, expMatches]);

  useEffect(() => {
    setActiveIndex(0);
  }, [filteredItems.length, query]);

  const handleSelect = useCallback(
    (item) => {
      if (!item) return;
      onClose();
      navigate(item.path);
    },
    [navigate, onClose]
  );

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (filteredItems.length > 0 ? (prev + 1) % filteredItems.length : 0));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        filteredItems.length > 0 ? (prev - 1 + filteredItems.length) % filteredItems.length : 0
      );
      return;
    }
    if (e.key === 'Enter' && filteredItems[activeIndex]) {
      e.preventDefault();
      handleSelect(filteredItems[activeIndex]);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="cmdk-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Quick navigation and search palette"
      data-testid="command-palette"
      onKeyDown={handleKeyDown}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cmdk-dialog">
        <div className="cmdk-input-row">
          <Search size={18} className="cmdk-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            className="cmdk-input"
            aria-label="Jump to page or search expenditures"
            placeholder="Jump to page, action, or search expenditures..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-testid="command-palette-input"
          />
          <button
            type="button"
            className="fs-btn fs-btn-ghost cmdk-close-btn"
            onClick={onClose}
            aria-label="Close quick navigation palette"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="cmdk-results" role="listbox" aria-label="Search results">
          {filteredItems.length === 0 ? (
            <div className="cmdk-empty">
              {isSearching ? 'Searching expenditures…' : `No results for "${query}"`}
            </div>
          ) : (
            filteredItems.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                className={`cmdk-item ${idx === activeIndex ? 'active' : ''}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => handleSelect(item)}
              >
                <span className="cmdk-item-main">
                  <span className="cmdk-item-group">{item.group}</span>
                  <span className="cmdk-item-label">{item.label}</span>
                  {item.subtitle && <span className="cmdk-item-sub fs-num">{item.subtitle}</span>}
                </span>
                <span className="cmdk-item-right">
                  {item.amount !== undefined && (
                    <span className="cmdk-item-amount fs-num fs-privacy-mask">
                      {formatCurrency(item.amount)}
                    </span>
                  )}
                  <CornerDownLeft size={14} aria-hidden="true" />
                </span>
              </button>
            ))
          )}
        </div>

        <footer className="cmdk-footer">
          <span>↑↓ Navigate</span>
          <span>↵ Open</span>
          <span>Esc Close</span>
        </footer>
      </div>
    </div>
  );
};

export default CommandPalette;
