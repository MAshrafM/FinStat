// frontend/src/pages/expenditure/AddExpenditurePage.js
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { createExpenditure, getLatestExpenditure } from '../../services/expenditureService';
import bankAccountService from '../../services/bankAccountService';
import { useToast } from '../../context/ToastContext';
import { PageHeader, Loading } from '../../components/ui';
import ExpenditureSubNav from './ExpenditureSubNav';
import ExpenditureForm from './ExpenditureForm';
import './Expenditure.css';

const AddExpenditurePage = () => {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [lastRecord, setLastRecord] = useState({ bank: 0, cash: 0, prepaid: 0 });
  const [bankAccounts, setBankAccounts] = useState([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;
    Promise.all([
      getLatestExpenditure().catch((err) => {
        console.error('Failed to fetch latest expenditure:', err);
        return null;
      }),
      bankAccountService.listAccounts().catch((err) => {
        console.error('Failed to fetch bank accounts:', err);
        return [];
      }),
    ]).then(([data, accounts]) => {
      if (!isMounted) return;
      if (data) {
        setLastRecord({
          bank: data.runningBalances?.bank ?? data.bank ?? 0,
          cash: data.runningBalances?.cash ?? data.cash ?? 0,
          prepaid: data.runningBalances?.prepaid ?? data.prepaid ?? 0,
        });
      }
      setBankAccounts(Array.isArray(accounts) ? accounts : []);
      setIsLoading(false);
    });

    return () => {
      isMounted = false;
    };
  }, []);

  const handleSubmit = async (dataToSubmit, requestOptions = {}) => {
    try {
      await createExpenditure(dataToSubmit, requestOptions);
      showToast('Expenditure added successfully', 'success');
      navigate('/expenditures');
    } catch (error) {
      console.error('Failed to create expenditure:', error);
    }
  };

  return (
    <div className="fs-page">
      <PageHeader
        title="New Expenditure"
        subtitle="Record a single or split transaction"
      />
      <ExpenditureSubNav />
      {isLoading ? (
        <Loading variant="form-field" text="Loading expenditure..." />
      ) : (
        <ExpenditureForm
          onSubmit={handleSubmit}
          onCancel={() => navigate('/expenditures')}
          mode="create"
          lastRecord={lastRecord}
          initialBankAccounts={bankAccounts}
        />
      )}
    </div>
  );
};

export default AddExpenditurePage;
