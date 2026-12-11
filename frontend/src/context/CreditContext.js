// frontend/src/context/CreditContext.js
import React, { createContext, useState, useEffect, useContext, useCallback, useMemo, useRef } from 'react';
import { getOverallSummary } from '../services/creditCardService';

const CreditContext = createContext();

export const useCreditData = () => {
  return useContext(CreditContext);
};

export const CreditProvider = ({ children }) => {
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [creditCardsSummary, setCreditCardsSummary] = useState([]);
  const isMountedRef = useRef(true);

  const fetchCreditData = useCallback(async () => {
    try {
      setIsLoading(true);
      setError(null);
      const summaryData = await getOverallSummary();
      if (isMountedRef.current) {
        setCreditCardsSummary(summaryData);
      }
    } catch (err) {
      console.error('Failed to load global data:', err);
      if (isMountedRef.current) {
        setError(err);
      }
    } finally {
      if (isMountedRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    fetchCreditData();
    return () => {
      isMountedRef.current = false;
    };
  }, [fetchCreditData]);

  const value = useMemo(
    () => ({ creditCardsSummary, isLoading, error, refetchCreditSummary: fetchCreditData }),
    [creditCardsSummary, isLoading, error, fetchCreditData]
  );

  return <CreditContext.Provider value={value}>{children}</CreditContext.Provider>;
};
