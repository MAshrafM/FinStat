// frontend/src/services/goalService.js
import apiClient from './apiClient';

export async function getGoals() {
  const res = await apiClient.get('/goals');
  return (
    res?.data || {
      goals: [],
      summary: {
        totalTarget: 0,
        totalSaved: 0,
        activeCount: 0,
        completedCount: 0,
      },
    }
  );
}

export async function createGoal(payload, options = {}) {
  const res = await apiClient.post('/goals', payload, options);
  return res?.data;
}

export async function updateGoal(id, payload, options = {}) {
  const res = await apiClient.put(`/goals/${id}`, payload, options);
  return res?.data;
}

export async function contributeToGoal(id, amount, options = {}) {
  const res = await apiClient.post(`/goals/${id}/contribute`, { amount }, options);
  return res?.data;
}

export async function deleteGoal(id, options = {}) {
  const res = await apiClient.delete(`/goals/${id}`, options);
  return res?.data;
}

const goalService = {
  getGoals,
  createGoal,
  updateGoal,
  contributeToGoal,
  deleteGoal,
};

export default goalService;
