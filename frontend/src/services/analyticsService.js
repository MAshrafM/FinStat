// frontend/src/services/analyticsService.js
import apiClient from './apiClient';

const BASE = '/api/analytics';

const getNetWorthBreakdown = async (range = '90d') =>
  apiClient.get(`${BASE}/net-worth-breakdown?range=${encodeURIComponent(range)}`);

const getComparisons = async (period = 'mom') =>
  apiClient.get(`${BASE}/comparisons?period=${encodeURIComponent(period)}`);

const getBenchmarks = async (range = '90d') =>
  apiClient.get(`${BASE}/benchmarks?range=${encodeURIComponent(range)}`);

const simulateFire = async (payload = {}) =>
  apiClient.post(`${BASE}/fire-simulate`, payload);

const getIncomeMix = async (months = 12) =>
  apiClient.get(`${BASE}/income-mix?months=${encodeURIComponent(months)}`);

const getAnomalies = async (months = 12) =>
  apiClient.get(`${BASE}/anomalies?months=${encodeURIComponent(months)}`);

const analyticsService = {
  getNetWorthBreakdown,
  getComparisons,
  getBenchmarks,
  simulateFire,
  getIncomeMix,
  getAnomalies,
};

export default analyticsService;
