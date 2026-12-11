// frontend/src/context/BankContext.js
import React, { createContext, useState, useEffect, useContext, useMemo } from 'react';
import { getLatestExpenditure } from '../services/expenditureService';

const BankContext = createContext();

export const useBankData = () => {
  return useContext(BankContext);
};

export const BankProvider = ({ children }) => {
  const [bankAccountData, setBankAccountData] = useState({});
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let isMounted = true;
    const fetchBankData = async () => {
      try {
        setIsLoading(true);
        setError(null);
        const latestData = await getLatestExpenditure();
        if (isMounted) {
          setBankAccountData(latestData);
        }
      } catch (err) {
        console.error('Failed to load Bank data:', err);
        if (isMounted) {
          setError(err);
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    };
    fetchBankData();
    return () => {
      isMounted = false;
    };
  }, []);

  const value = useMemo(
    () => ({ bankAccountData, isLoading, error }),
    [bankAccountData, isLoading, error]
  );

  return <BankContext.Provider value={value}>{children}</BankContext.Provider>;
};
