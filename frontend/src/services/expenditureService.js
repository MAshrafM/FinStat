// frontend/src/services/expenditureService.js
import { BASE_API_URL } from '../config/api';
import apiClient from './apiClient';

const API_URL = `${BASE_API_URL}/expenditures`;

export const getExpenditures = (page = 1, limit = 25, typeOrFilters, options = {}) => {
  const params = new URLSearchParams();
  params.set('page', String(page));
  params.set('limit', String(limit));

  if (typeof typeOrFilters === 'string' && typeOrFilters && typeOrFilters !== 'all') {
    params.set('type', typeOrFilters);
  } else if (typeOrFilters && typeof typeOrFilters === 'object') {
    const {
      type,
      search,
      startDate,
      endDate,
      category,
      paymentMethod,
      minAmount,
      maxAmount,
    } = typeOrFilters;
    if (type && type !== 'all') params.set('type', type);
    if (search && String(search).trim()) params.set('search', String(search).trim());
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);
    if (category && category !== 'all') params.set('category', category);
    if (paymentMethod && paymentMethod !== 'all') params.set('paymentMethod', paymentMethod);
    if (minAmount !== undefined && minAmount !== null && String(minAmount).trim() !== '') {
      params.set('minAmount', String(minAmount).trim());
    }
    if (maxAmount !== undefined && maxAmount !== null && String(maxAmount).trim() !== '') {
      params.set('maxAmount', String(maxAmount).trim());
    }
  }

  return apiClient.get(`${API_URL}?${params.toString()}`, options);
};

export const previewStatementImport = (formData, options = {}) =>
  apiClient.post(`${API_URL}/import/preview`, formData, options);

export const commitStatementImport = (rows, options = {}) =>
  apiClient.post(`${API_URL}/import/commit`, { rows }, options);

export const getAllExpendituresForAnalysis = (options = {}) =>
  apiClient.get(`${API_URL}/all`, options);

export const getExpenditureById = (id, options = {}) =>
  apiClient.get(`${API_URL}/${id}`, options);

export const getLatestExpenditure = (options = {}) =>
  apiClient.get(`${API_URL}/latest`, options);

export const getRecurringExpenditures = (options = {}) =>
  apiClient.get(`${API_URL}/recurring`, options);

export const createExpenditure = (data, options = {}) =>
  apiClient.post(API_URL, data, options);

export const updateExpenditure = (id, data, options = {}) =>
  apiClient.put(`${API_URL}/${id}`, data, options);

export const deleteExpenditure = (id, options = {}) =>
  apiClient.delete(`${API_URL}/${id}`, options);

export const bulkUpdateCategory = (ids, category, options = {}) =>
  apiClient.post(`${API_URL}/bulk-category`, { ids, category }, options);

export const bulkDeleteExpenditures = (ids, options = {}) =>
  apiClient.post(`${API_URL}/bulk-delete`, { ids }, options);
