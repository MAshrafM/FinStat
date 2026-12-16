// frontend/src/services/fractionalRealEstateService.js
import apiClient from './apiClient';

export async function getFractionalProperties(params = {}) {
  const query = new URLSearchParams();
  if (params.provider && params.provider !== 'all') query.set('provider', params.provider);
  if (params.status && params.status !== 'all') query.set('status', params.status);
  const qs = query.toString();
  const res = await apiClient.get(`/fractional-real-estate${qs ? `?${qs}` : ''}`);
  return res?.data || { items: [], summary: {} };
}

export async function getFractionalPropertyById(id) {
  const res = await apiClient.get(`/fractional-real-estate/${id}`);
  return res?.data;
}

export async function createFractionalProperty(payload, options = {}) {
  const res = await apiClient.post('/fractional-real-estate', payload, options);
  return res?.data;
}

export async function updateFractionalProperty(id, payload, options = {}) {
  const res = await apiClient.put(`/fractional-real-estate/${id}`, payload, options);
  return res?.data;
}

export async function deleteFractionalProperty(id, options = {}) {
  const res = await apiClient.delete(`/fractional-real-estate/${id}`, options);
  return res?.data;
}

export async function addRentalPayout(id, payload, options = {}) {
  const res = await apiClient.post(`/fractional-real-estate/${id}/rentals`, payload, options);
  return res?.data;
}

export async function deleteRentalPayout(id, rentalId, options = {}) {
  const res = await apiClient.delete(`/fractional-real-estate/${id}/rentals/${rentalId}`, options);
  return res?.data;
}

export async function payInstallment(id, installmentId, payload, options = {}) {
  const res = await apiClient.post(
    `/fractional-real-estate/${id}/installments/${installmentId}/pay`,
    payload,
    options
  );
  return res?.data;
}

export async function updateInstallment(id, installmentId, payload, options = {}) {
  const res = await apiClient.put(
    `/fractional-real-estate/${id}/installments/${installmentId}`,
    payload,
    options
  );
  return res?.data;
}

export async function addPurchaseTranche(id, payload, options = {}) {
  const res = await apiClient.post(`/fractional-real-estate/${id}/purchases`, payload, options);
  return res?.data;
}

export async function deletePurchaseTranche(id, purchaseId, options = {}) {
  const res = await apiClient.delete(`/fractional-real-estate/${id}/purchases/${purchaseId}`, options);
  return res?.data;
}

export async function recordExit(id, payload, options = {}) {
  const res = await apiClient.post(`/fractional-real-estate/${id}/exits`, payload, options);
  return res?.data;
}

export async function deleteExit(id, exitId, options = {}) {
  const res = await apiClient.delete(`/fractional-real-estate/${id}/exits/${exitId}`, options);
  return res?.data;
}

const fractionalRealEstateService = {
  getFractionalProperties,
  getFractionalPropertyById,
  createFractionalProperty,
  updateFractionalProperty,
  deleteFractionalProperty,
  addRentalPayout,
  deleteRentalPayout,
  addPurchaseTranche,
  deletePurchaseTranche,
  payInstallment,
  updateInstallment,
  recordExit,
  deleteExit,
};

export default fractionalRealEstateService;
