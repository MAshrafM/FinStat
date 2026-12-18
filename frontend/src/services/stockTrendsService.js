// frontend/src/services/stockTrendsService.js
import apiClient from './apiClient';

const BASE = '/api/stocks';

const getStockTrends = async () => apiClient.get(`${BASE}/trends`);

const getStockHistory = async (ticker) =>
  apiClient.get(`${BASE}/${encodeURIComponent(ticker)}/history`);

const getWatchlist = async () => apiClient.get(`${BASE}/watchlist`);

const addWatchlistTicker = async (payload) =>
  apiClient.post(`${BASE}/watchlist`, payload);

const removeWatchlistTicker = async (ticker) =>
  apiClient.delete(`${BASE}/watchlist/${encodeURIComponent(ticker)}`);

const stockTrendsService = {
  getStockTrends,
  getStockHistory,
  getWatchlist,
  addWatchlistTicker,
  removeWatchlistTicker,
};

export default stockTrendsService;
