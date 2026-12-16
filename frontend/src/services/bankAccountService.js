// frontend/src/services/bankAccountService.js
import apiClient from './apiClient';

const BASE = '/api/bank-accounts';

const unwrap = (res) => (res && res.data && res.data.data !== undefined ? res.data.data : res?.data);

const listAccounts = async ({ includeArchived = false, accountType, legacyBucket } = {}) => {
  const params = {};
  if (includeArchived) params.includeArchived = 'true';
  if (accountType) params.accountType = accountType;
  if (legacyBucket) params.legacyBucket = legacyBucket;
  const res = await apiClient.get(BASE, { params });
  const data = unwrap(res);
  return Array.isArray(data) ? data : [];
};

const getAccountById = async (id) => {
  const res = await apiClient.get(`${BASE}/${id}`);
  return unwrap(res);
};

const createAccount = async (payload, config = {}) => {
  const res = await apiClient.post(BASE, payload, config);
  return unwrap(res);
};

const updateAccount = async (id, payload) => {
  const res = await apiClient.put(`${BASE}/${id}`, payload);
  return unwrap(res);
};

const deleteAccount = async (id) => {
  const res = await apiClient.delete(`${BASE}/${id}`);
  return res?.data || { success: true };
};

const bankAccountService = {
  listAccounts,
  getAccountById,
  createAccount,
  updateAccount,
  deleteAccount,
};

export default bankAccountService;
