// frontend/src/components/common/AccountSelector.js
import React from 'react';
import PropTypes from 'prop-types';

const SOURCE_OPTIONS = [
  { value: 'Bank', label: 'Bank Account' },
  { value: 'Cash', label: 'Cash Ledger' },
];

const DESTINATION_OPTIONS = [
  { value: 'Bank', label: 'Bank Account' },
  { value: 'Cash', label: 'Cash Ledger' },
  { value: 'Prepaid', label: 'Prepaid Card' },
];

const BUCKET_TO_METHOD = {
  bank: 'Bank',
  cash: 'Cash',
  prepaid: 'Prepaid',
};

/**
 * Reusable Account Selector dropdown for asset bridge & expenditure transactions.
 * Enforces architectural asymmetry in legacy mode:
 * - 'source' direction (outflows / asset purchases) allows only Bank and Cash.
 * - 'destination' direction (inflows / liquidations / coupons) allows Bank, Cash, and Prepaid.
 *
 * When optional `accounts` (BankAccount[]) is supplied and non-empty, renders named accounts
 * filtered to active non-archived entries (plus any currently selected account) and invokes
 * `onAccountSelect(account)` alongside `onChange`.
 */
const AccountSelector = ({
  value = 'Bank',
  onChange,
  direction = 'source',
  label,
  disabled = false,
  name,
  className = 'form-group',
  selectClassName = '',
  id,
  required = false,
  accounts = null,
  selectedAccountId = '',
  onAccountSelect = null,
  allowAllBuckets = false,
}) => {
  const isSource = direction === 'source';
  const defaultLabel = isSource ? 'Paid From (Source Account)' : 'Deposit To (Destination Account)';
  const displayLabel = label !== undefined ? label : defaultLabel;
  const fieldName = name || (isSource ? 'sourceAccount' : 'destinationAccount');
  const selectId = id || `account-selector-${fieldName}`;

  const hasNamedAccounts = Array.isArray(accounts) && accounts.length > 0;

  if (hasNamedAccounts) {
    const allowedBuckets = allowAllBuckets
      ? ['bank', 'cash', 'prepaid']
      : isSource
        ? ['bank', 'cash']
        : ['bank', 'cash', 'prepaid'];

    const filteredAccounts = accounts.filter(
      (acc) =>
        acc &&
        allowedBuckets.includes(acc.legacyBucket) &&
        (!acc.isArchived || acc._id === selectedAccountId)
    );

    const handleNamedChange = (e) => {
      const nextId = e.target.value;
      const matched = filteredAccounts.find((a) => a._id === nextId) || null;
      if (typeof onAccountSelect === 'function') {
        onAccountSelect(matched);
      }
      if (typeof onChange === 'function') {
        const legacyVal = matched ? BUCKET_TO_METHOD[matched.legacyBucket] || 'Bank' : value;
        onChange({ target: { name: fieldName, value: legacyVal, accountId: nextId, account: matched } });
      }
    };

    return (
      <div className={className}>
        {displayLabel && <label htmlFor={selectId}>{displayLabel}</label>}
        <select
          id={selectId}
          name={fieldName}
          value={selectedAccountId || ''}
          onChange={handleNamedChange}
          disabled={disabled}
          className={selectClassName}
          required={required}
        >
          <option value="">Default ({value})</option>
          {filteredAccounts.map((acc) => (
            <option key={acc._id} value={acc._id}>
              {acc.name} ({acc.accountType})
            </option>
          ))}
        </select>
      </div>
    );
  }

  const options = isSource ? SOURCE_OPTIONS : DESTINATION_OPTIONS;

  return (
    <div className={className}>
      {displayLabel && <label htmlFor={selectId}>{displayLabel}</label>}
      <select
        id={selectId}
        name={fieldName}
        value={value}
        onChange={onChange}
        disabled={disabled}
        className={selectClassName}
        required={required}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
};

AccountSelector.propTypes = {
  value: PropTypes.string,
  onChange: PropTypes.func.isRequired,
  direction: PropTypes.oneOf(['source', 'destination']),
  label: PropTypes.string,
  disabled: PropTypes.bool,
  name: PropTypes.string,
  className: PropTypes.string,
  selectClassName: PropTypes.string,
  id: PropTypes.string,
  required: PropTypes.bool,
  accounts: PropTypes.arrayOf(
    PropTypes.shape({
      _id: PropTypes.string.isRequired,
      name: PropTypes.string.isRequired,
      accountType: PropTypes.string,
      legacyBucket: PropTypes.string,
      isArchived: PropTypes.bool,
    })
  ),
  selectedAccountId: PropTypes.string,
  onAccountSelect: PropTypes.func,
  allowAllBuckets: PropTypes.bool,
};

export default AccountSelector;
