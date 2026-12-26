// frontend/src/pages/credit-cards/AddCardModal.js
import React, { useState } from 'react';
import Modal from '../../components/Modal';
import { createCard } from '../../services/creditCardService';
import { extractApiError } from '../../utils/errorHelpers';
import useSubmitGuard from '../../hooks/useSubmitGuard';

const AddCardModal = ({ isOpen, onClose, onCardAdded }) => {
  const { isSubmitting, runWithGuard, resetKey } = useSubmitGuard();
  const [formData, setFormData] = useState({
    name: '',
    bank: '',
    last4: '',
    limit: '',
    billingCycleDay: '',
  });
  const [error, setError] = useState('');

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const trimmedLast4 = (formData.last4 || '').trim();
    if (!/^\d{4}$/.test(trimmedLast4)) {
      setError('Card Last 4 Digits must be exactly 4 numbers.');
      return;
    }

    const day = parseInt(formData.billingCycleDay, 10);
    if (Number.isNaN(day) || day < 1 || day > 28) {
      setError('Billing Cycle Day must be between 1 and 28.');
      return;
    }

    try {
      const dataToSubmit = {
        ...formData,
        last4: trimmedLast4,
        limit: parseFloat(formData.limit),
        billingCycleDay: day,
      };
      await runWithGuard(async ({ idempotencyKey }) => {
        await createCard(dataToSubmit, { headers: { 'Idempotency-Key': idempotencyKey } });
        onCardAdded();
        resetKey();
        onClose();
      });
    } catch (err) {
      setError(extractApiError(err) || 'Failed to create card. Please review your details and try again.');
      console.error(err);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Add New Credit Card">
      <form onSubmit={handleSubmit} className="cc-modal-form">
        <div className="cc-modal-field">
          <label htmlFor="cc-add-name">Card Name / Nickname</label>
          <input
            id="cc-add-name"
            type="text"
            name="name"
            className="cc-modal-input"
            placeholder="e.g., Visa Gold, Everyday Card"
            value={formData.name}
            onChange={handleChange}
            required
          />
        </div>
        <div className="cc-modal-field">
          <label htmlFor="cc-add-bank">Bank</label>
          <input
            id="cc-add-bank"
            type="text"
            name="bank"
            className="cc-modal-input"
            placeholder="e.g., CIB, NBE"
            value={formData.bank}
            onChange={handleChange}
            required
          />
        </div>
        <div className="cc-modal-field">
          <label htmlFor="cc-add-last4">Card Last 4 Digits</label>
          <input
            id="cc-add-last4"
            type="text"
            name="last4"
            inputMode="numeric"
            pattern="\d{4}"
            maxLength={4}
            className="cc-modal-input fs-num"
            placeholder="e.g., 7721"
            value={formData.last4}
            onChange={handleChange}
            required
          />
        </div>
        <div className="cc-modal-field">
          <label htmlFor="cc-add-limit">Credit Limit</label>
          <input
            id="cc-add-limit"
            type="number"
            step="1"
            name="limit"
            className="cc-modal-input fs-num"
            placeholder="e.g., 50000"
            value={formData.limit}
            onChange={handleChange}
            required
          />
        </div>
        <div className="cc-modal-field">
          <label htmlFor="cc-add-cycle">Billing Cycle Day</label>
          <input
            id="cc-add-cycle"
            type="number"
            name="billingCycleDay"
            className="cc-modal-input fs-num"
            placeholder="Day of the month (1-28)"
            value={formData.billingCycleDay}
            onChange={handleChange}
            required
          />
        </div>

        {error && (
          <p className="cc-modal-error" role="alert">
            {error}
          </p>
        )}

        <div className="cc-modal-actions">
          <button type="button" className="fs-btn fs-btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="fs-btn fs-btn-primary" disabled={isSubmitting}>
            {isSubmitting ? 'Adding...' : 'Add Card'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default AddCardModal;
