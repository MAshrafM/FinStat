// frontend/src/context/GoldContext.js
import React, { createContext, useState, useEffect, useContext, useMemo } from 'react';
import { getGoldSummary, getGoldPrice } from '../services/goldService';

const GoldContext = createContext();

export const useGoldData = () => {
  return useContext(GoldContext);
};

export const GoldProvider = ({ children }) => {
  const [goldSummary, setGoldSummary] = useState([]);
  const [marketPrices, setMarketPrices] = useState({});
  const [overallTotalPaid, setOverallTotalPaid] = useState(0);
  const [goldtotalNow, setGoldTotalNow] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let isMounted = true;
    const fetchGoldData = async () => {
      try {
        setIsLoading(true);
        setError(null);
        const [goldSummaryData, marketPricesData] = await Promise.all([
          getGoldSummary(),
          getGoldPrice(),
        ]);

        if (!isMounted) return;
        const safeSummary = Array.isArray(goldSummaryData) ? goldSummaryData : [];
        const safePrices = marketPricesData && typeof marketPricesData === 'object' ? marketPricesData : {};

        setGoldSummary(safeSummary);
        setMarketPrices(safePrices);

        const holdItems = safeSummary.filter((item) => item.status === 'hold' || !item.status);
        const totalP = holdItems.reduce((sum, item) => sum + (item.totalPaid || 0), 0);
        setOverallTotalPaid(totalP);

        const totalNow = holdItems.reduce((previous, item) => {
          const currentPricePerGram = safePrices[item.karat] || 0;
          return previous + (item.totalWeight || 0) * currentPricePerGram;
        }, 0);
        setGoldTotalNow(totalNow);
      } catch (err) {
        console.error('Failed to load Gold data:', err);
        if (isMounted) {
          setError(err);
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    };
    fetchGoldData();
    return () => {
      isMounted = false;
    };
  }, []);

  const value = useMemo(
    () => ({
      goldSummary,
      marketPrices,
      overallTotalPaid,
      goldtotalNow,
      isLoading,
      error,
    }),
    [goldSummary, marketPrices, overallTotalPaid, goldtotalNow, isLoading, error]
  );

  return <GoldContext.Provider value={value}>{children}</GoldContext.Provider>;
};
