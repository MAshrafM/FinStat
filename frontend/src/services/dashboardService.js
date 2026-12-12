// frontend/src/services/dashboardService.js
import { BASE_API_URL } from '../config/api';
import apiClient from './apiClient';

const API_URL = `${BASE_API_URL}/dashboard`;

/**
 * Fetches the consolidated backend Dashboard summary snapshot (Phase A2-4b / A2-5b):
 * canonical Net Worth, portfolio, batched credit cards, active monthly budgets,
 * lending summary, and savings/forex metrics in a single round-trip.
 *
 * @param {Object} [options={}] - Optional apiClient request options (e.g. { signal })
 * @returns {Promise<{ success: boolean, data: Object }>}
 */
export const getDashboardSummary = (options = {}) =>
  apiClient.get(`${API_URL}/summary`, options);

export const getNetWorthHistory = (range = '90d', options = {}) =>
  apiClient.get(`${API_URL}/net-worth-history?range=${encodeURIComponent(range)}`, {
    suppressToast: true,
    ...options,
  });

export const getCashFlowRunway = (days = 30, options = {}) =>
  apiClient.get(`${API_URL}/cash-flow-runway?days=${encodeURIComponent(days)}`, {
    suppressToast: true,
    ...options,
  });

const dashboardService = {
  getDashboardSummary,
  getNetWorthHistory,
  getCashFlowRunway,
};

export default dashboardService;
