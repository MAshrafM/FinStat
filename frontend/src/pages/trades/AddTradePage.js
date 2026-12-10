// frontend/src/pages/trades/AddTradePage.js
import React from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { createTrade } from '../../services/tradeService';
import { useToast } from '../../context/ToastContext';
import { extractApiError, shouldShowErrorToast } from '../../utils/errorHelpers';
import TradeForm from './TradeForm';

const AddTradePage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { showToast, addToast } = useToast();
  const notify = showToast || addToast;

  const prefill = location.state?.prefill || {};
  const initialData = {
    ...prefill,
    stockCode: prefill.stockCode || prefill.ticker || '',
    type: prefill.type || (prefill.action ? (prefill.action.toUpperCase() === 'SELL' ? 'Sell' : 'Buy') : 'Buy'),
  };

  const handleFormSubmit = async (formData, requestOptions = {}) => {
    try {
      await createTrade(formData, requestOptions);
      if (notify) notify('Trade created successfully!', 'success');
      navigate('/trades');
    } catch (err) {
      console.error('Failed to create trade:', err);
      if (notify && shouldShowErrorToast(err)) {
        notify(extractApiError(err) || 'Failed to create trade. Please try again.', 'error');
      }
    }
  };

  return (
    <div className="page-container trade-form-page">
      <div className="page-header">
        <p className="trade-log-subtitle">Stock Trading &gt; Add Trade</p>
        <h1>Add New Trade</h1>
      </div>
      <TradeForm initialData={initialData} onFormSubmit={handleFormSubmit} />
    </div>
  );
};

export default AddTradePage;
