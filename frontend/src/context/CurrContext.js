// frontend/src/context/CurrContext.js
import React, { createContext, useState, useEffect, useContext, useMemo } from 'react';
import { getCurrency, getCurrencySummary, getCurrencyPrice } from '../services/currencyService';

const CurrContext = createContext();

export const useCurrData = () => {
  return useContext(CurrContext);
};

export const currencyMap = {
  Dollar: 'USD',
  Euro: 'EUR',
  Pound: 'GBP',
  Yen: 'JPY',
  Riyal: 'SAR',
};

export const CurrProvider = ({ children }) => {
  const [currency, setCurrency] = useState([]);
  const [currencySummary, setCurrencySummary] = useState([]);
  const [currencyPrice, setCurrencyPrice] = useState({});
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let isMounted = true;
    const fetchCurrData = async () => {
      try {
        setIsLoading(true);
        setError(null);
        const [currencyRes, currencySummaryRes, currencyPriceRes] = await Promise.all([
          getCurrency(),
          getCurrencySummary(),
          getCurrencyPrice(),
        ]);

        if (!isMounted) return;
        setCurrency(currencyRes);
        setCurrencyPrice(currencyPriceRes);

        if (Array.isArray(currencySummaryRes) && Array.isArray(currencyPriceRes) && currencyPriceRes.length > 0) {
          currencySummaryRes.forEach((curr) => {
            const currencyCode = currencyMap[curr._id];
            const price = currencyPriceRes.find((p) => p.currencyID === currencyCode);
            if (price) {
              curr.currentPrice = price.sellRate;
            }
          });
        }

        setCurrencySummary(currencySummaryRes);
      } catch (err) {
        console.error('Failed to load Currency data:', err);
        if (isMounted) {
          setError(err);
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    };

    fetchCurrData();
    return () => {
      isMounted = false;
    };
  }, []);

  const value = useMemo(
    () => ({
      currency,
      currencySummary,
      currencyPrice,
      isLoading,
      error,
    }),
    [currency, currencySummary, currencyPrice, isLoading, error]
  );

  return <CurrContext.Provider value={value}>{children}</CurrContext.Provider>;
};
