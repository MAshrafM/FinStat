// frontend/src/services/smsIngestService.js
import apiClient, { clearApiCache } from './apiClient';

const BASE = '/api/sms-ingest';

const unwrap = (res) => (res && res.data !== undefined ? res.data : res);

export const getSmsWebhookUrl = () => {
  const configured = process.env.REACT_APP_API_URL || '';
  if (configured) {
    const clean = configured.replace(/\/+$/, '');
    return clean.endsWith('/api') ? `${clean}/sms-ingest/receive` : `${clean}/api/sms-ingest/receive`;
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin.replace(/\/+$/, '')}/api/sms-ingest/receive`;
  }
  return '/api/sms-ingest/receive';
};

export const getSmsTokenStatus = async (options = {}) => {
  const res = await apiClient.get(`${BASE}/token/status`, options);
  return unwrap(res);
};

export const generateSmsToken = async () => {
  const res = await apiClient.post(`${BASE}/token`, {});
  return unwrap(res);
};

export const revokeSmsToken = async () => {
  const res = await apiClient.delete(`${BASE}/token`);
  return unwrap(res);
};

export const listPendingSms = async (params = {}, options = {}) => {
  const qs = new URLSearchParams();
  if (params.status) qs.set('status', String(params.status));
  if (params.limit !== undefined && params.limit !== null) qs.set('limit', String(params.limit));
  const query = qs.toString();
  const url = query ? `${BASE}/pending?${query}` : `${BASE}/pending`;
  const res = await apiClient.get(url, options);
  return unwrap(res);
};

export const getPendingSmsCount = async (options = {}) => {
  const res = await apiClient.get(`${BASE}/pending/count`, options);
  return unwrap(res);
};

export const approvePendingSms = async (id, payload) => {
  const res = await apiClient.post(`${BASE}/pending/${id}/approve`, payload);
  clearApiCache();
  return unwrap(res);
};

export const dismissPendingSms = async (id) => {
  const res = await apiClient.post(`${BASE}/pending/${id}/dismiss`, {});
  clearApiCache();
  return unwrap(res);
};

const smsIngestService = {
  getSmsWebhookUrl,
  getSmsTokenStatus,
  generateSmsToken,
  revokeSmsToken,
  listPendingSms,
  getPendingSmsCount,
  approvePendingSms,
  dismissPendingSms,
};

export default smsIngestService;
