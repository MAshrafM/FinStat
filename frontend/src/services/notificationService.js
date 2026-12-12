// frontend/src/services/notificationService.js
import apiClient from './apiClient';

/**
 * Fetches upcoming & overdue financial notifications for the authenticated user.
 * Uses `suppressToast: true` by default so background badge fetches do not spam toasts.
 *
 * @param {number} [days=7]
 * @param {Object} [options={}]
 * @returns {Promise<{ days: number, totalCount: number, overdueCount: number, items: Array<Object> }>}
 */
export async function getUpcomingNotifications(days = 7, options = {}) {
  const res = await apiClient.get(`/notifications/upcoming?days=${encodeURIComponent(days)}`, {
    suppressToast: true,
    ...options,
  });
  return res?.data || { days, totalCount: 0, overdueCount: 0, items: [] };
}

const notificationService = {
  getUpcomingNotifications,
};

export default notificationService;
