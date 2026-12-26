// frontend/src/pages/credit-cards/EditCardModal.js
import React, { useState, useEffect } from 'react';
import Modal from '../../components/Modal';
import { updateCard } from '../../services/creditCardService';
import useSubmitGuard from '../../hooks/useSubmitGuard';

const EditCardModal = ({ isOpen, onClose, card, onCardUpdated }) => {
  const { isSubmitting, runWithGuard } = useSubmitGuard();
  const [formData, setFormData] = useState({
    name: '',
    bank: '',
    last4: '',
    limit: '',
    billingCycleDay: '',
  });
  const [error, setError] = useState('');

  useEffect(() => {
    if (card) {
      setFormData({
        name: card.name || '',
        bank: card.bank || '',
        last4: card.last4 || '',
        limit: card.limit !== undefined ? card.limit.toString() : '',
        billingCycleDay: card.billingCycleDay !== undefined ? card.billingCycleDay.toString() : '',
      });
      setError('');
    }
  }, [card]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!card || !card._id) return;
    setError('');

    const trimmedLast4 = (formData.last4 || '').trim();
    if (!/^\d{4}$/.test(trimmedLast4)) {
      setError('Card Last 4 Digits must be exactly 4 numbers.');
      return;
    }

    const day = parseInt(formData.billingCycleDay, 10);
    if (Number.isNaN(day) || day < 1 || day > 31) {
      setError('Billing Cycle Day must be between 1 and 31.');
      return;
    }

    const limitVal = parseFloat(formData.limit);
    if (Number.isNaN(limitVal) || limitVal < 0) {
      setError('Please enter a valid credit limit.');
      return;
    }

    try {
      const dataToSubmit = {
        name: formData.name,
        bank: formData.bank,
        last4: trimmedLast4,
        limit: limitVal,
        billingCycleDay: day,
      };

      const res = await runWithGuard(({ idempotencyKey }) =>
        updateCard(card._id, dataToSubmit, { headers: { 'Idempotency-Key': idempotencyKey } })
      );
      if (res === undefined) return;
      if (res && res.msg && !res._id) {
        setError(res.msg);
        return;
      }

      onCardUpdated(res);
      onClose();
    } catch (err) {
      setError('Failed to update credit card details.');
      console.error('Failed to update card:', err);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Edit Credit Card Details">
      <form onSubmit={handleSubmit} className="cc-modal-form">
        <div className="cc-modal-field">
          <label htmlFor="cc-edit-name">Card Name / Nickname</label>
          <input
            id="cc-edit-name"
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
          <label htmlFor="cc-edit-bank">Bank</label>
          <input
            id="cc-edit-bank"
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
          <label htmlFor="cc-edit-last4">Card Last 4 Digits</label>
          <input
            id="cc-edit-last4"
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
          <label htmlFor="cc-edit-limit">Credit Limit</label>
          <input
            id="cc-edit-limit"
            type="number"
            step="any"
            name="limit"
            className="cc-modal-input fs-num"
            placeholder="e.g., 50000"
            value={formData.limit}
            onChange={handleChange}
            required
          />
        </div>
        <div className="cc-modal-field">
          <label htmlFor="cc-edit-cycle">Billing Cycle Day</label>
          <input
            id="cc-edit-cycle"
            type="number"
            name="billingCycleDay"
            className="cc-modal-input fs-num"
            placeholder="Day of the month (1-31)"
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
            {isSubmitting ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default EditCardModal;
