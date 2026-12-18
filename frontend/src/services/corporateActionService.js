// frontend/src/services/corporateActionService.js
import { BASE_API_URL } from '../config/api';
import apiClient from './apiClient';

const API_URL = `${BASE_API_URL}/corporate-actions`;

/**
 * Fetch list of corporate actions with pagination and filters
 */
export const getCorporateActions = (params = {}, options = {}) => {
  const queryParams = new URLSearchParams();
  if (params.page) queryParams.append('page', params.page);
  if (params.limit) queryParams.append('limit', params.limit);
  if (params.stockCode) queryParams.append('stockCode', params.stockCode);
  if (params.broker) queryParams.append('broker', params.broker);
  if (params.type) queryParams.append('type', params.type);

  const queryString = queryParams.toString();
  const url = queryString ? `${API_URL}?${queryString}` : API_URL;
  return apiClient.get(url, options);
};

/**
 * Create a new corporate action
 */
export const createCorporateAction = (data, options = {}) => {
  return apiClient.post(API_URL, data, options);
};

/**
 * Delete a corporate action
 */
export const deleteCorporateAction = (id, options = {}) => {
  return apiClient.delete(`${API_URL}/${id}`, options);
};

/**
 * Execute Corporate Action Wizard (splits or bonus issues)
 */
export const executeCorporateActionWizard = (data, options = {}) => {
  return apiClient.post(`${BASE_API_URL}/trades/corporate-action/wizard`, data, options);
};

/**
 * Phase 5a (W5a): EGX Subscription Rights API helpers
 */
export const getRightsPositions = (params = {}, options = {}) => {
  const queryParams = new URLSearchParams();
  if (params.broker) queryParams.append('broker', params.broker);
  if (params.underlyingStockCode) queryParams.append('underlyingStockCode', params.underlyingStockCode);
  const qs = queryParams.toString();
  return apiClient.get(qs ? `${API_URL}/rights/positions?${qs}` : `${API_URL}/rights/positions`, options);
};

export const grantRights = (data, options = {}) =>
  apiClient.post(`${API_URL}/rights/grant`, data, options);

export const buyRights = (data, options = {}) =>
  apiClient.post(`${API_URL}/rights/buy`, data, options);

export const sellRights = (data, options = {}) =>
  apiClient.post(`${API_URL}/rights/sell`, data, options);

export const exerciseRights = (data, options = {}) =>
  apiClient.post(`${API_URL}/rights/exercise`, data, options);

export const expireRights = (data, options = {}) =>
  apiClient.post(`${API_URL}/rights/expire`, data, options);
