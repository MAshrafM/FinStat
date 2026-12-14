// frontend/src/pages/goals/GoalsPage.js
import React, { useState, useEffect, useCallback } from 'react';
import { Target, Plus, Trash2, CheckCircle2, Calendar, TrendingUp } from 'lucide-react';
import goalService from '../../services/goalService';
import ProtectedAction from '../../components/common/ProtectedAction';
import ConfirmModal from '../../components/common/ConfirmModal';
import { Loading } from '../../components/ui';
import { useSubmitGuard } from '../../hooks/useSubmitGuard';
import { formatCurrency } from '../../utils/formatters';
import './GoalsPage.css';

const DEFAULT_CATEGORIES = [
  'Emergency Fund',
  'Home Down Payment',
  'Vehicle',
  'Travel',
  'Education',
  'Investment Reserve',
  'Other',
];

function formatDate(iso) {
  if (!iso) return 'No target date';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'No target date';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function emitToast(message, type = 'success') {
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('app:toast', { detail: { message, type } }));
  }
}

const GoalsPage = () => {
  const [goals, setGoals] = useState([]);
  const [summary, setSummary] = useState({
    totalTarget: 0,
    totalSaved: 0,
    activeCount: 0,
    completedCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);

  // Create form state
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Emergency Fund');
  const [targetAmount, setTargetAmount] = useState('');
  const [currentAmount, setCurrentAmount] = useState('0');
  const [targetDate, setTargetDate] = useState('');
  const [notes, setNotes] = useState('');

  // Inline contribution state keyed by goal ID
  const [contributeGoalId, setContributeGoalId] = useState(null);
  const [contributeAmount, setContributeAmount] = useState('');
  const [pendingDeleteGoal, setPendingDeleteGoal] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const createGuard = useSubmitGuard();
  const contributeGuard = useSubmitGuard();

  const loadGoals = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await goalService.getGoals();
      setGoals(Array.isArray(data.goals) ? data.goals : []);
      if (data.summary) {
        setSummary(data.summary);
      }
    } catch (err) {
      setError(err?.message || 'Failed to load financial goals');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadGoals();
  }, [loadGoals]);

  const handleCreateGoal = async (event) => {
    event.preventDefault();
    setError('');
    const parsedTarget = Number(targetAmount);
    const parsedCurrent = Number(currentAmount || 0);
    if (!name.trim() || !Number.isFinite(parsedTarget) || parsedTarget < 1) {
      setError('Please enter a goal name and a valid target amount.');
      return;
    }

    try {
      await createGuard.runWithGuard(async ({ idempotencyKey }) => {
        await goalService.createGoal(
          {
            name: name.trim(),
            category,
            targetAmount: parsedTarget,
            currentAmount: Number.isFinite(parsedCurrent) && parsedCurrent >= 0 ? parsedCurrent : 0,
            targetDate: targetDate || null,
            notes: notes.trim(),
          },
          { headers: { 'Idempotency-Key': idempotencyKey } }
        );
      });
      setName('');
      setCategory('Emergency Fund');
      setTargetAmount('');
      setCurrentAmount('0');
      setTargetDate('');
      setNotes('');
      setShowCreateForm(false);
      emitToast('Financial goal created');
      await loadGoals();
    } catch (err) {
      setError(err?.message || 'Failed to create financial goal');
    }
  };

  const handleContribute = async (event, goalId) => {
    event.preventDefault();
    setError('');
    const parsedAmount = Number(contributeAmount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('Please enter a contribution amount greater than zero.');
      return;
    }

    try {
      await contributeGuard.runWithGuard(async ({ idempotencyKey }) => {
        await goalService.contributeToGoal(goalId, parsedAmount, {
          headers: { 'Idempotency-Key': idempotencyKey },
        });
      });
      setContributeGoalId(null);
      setContributeAmount('');
      emitToast('Contribution recorded');
      await loadGoals();
    } catch (err) {
      setError(err?.message || 'Failed to record contribution');
    }
  };

  const handleDeleteGoal = async () => {
    if (!pendingDeleteGoal) return;
    setError('');
    setIsDeleting(true);
    try {
      await goalService.deleteGoal(pendingDeleteGoal._id);
      setPendingDeleteGoal(null);
      emitToast('Financial goal deleted');
      await loadGoals();
    } catch (err) {
      setError(err?.message || 'Failed to delete financial goal');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <main className="goals-page" data-testid="goals-page">
      <header className="goals-header">
        <div>
          <h1 className="goals-title">
            <Target size={22} aria-hidden="true" />
            <span>Financial Goals</span>
          </h1>
          <p className="goals-subtitle">
            Track emergency funds, major purchases, and savings milestones.
          </p>
        </div>
        <ProtectedAction hide={true}>
          <button
            type="button"
            className="fs-btn fs-btn-primary goals-new-btn"
            data-testid="toggle-create-goal-btn"
            onClick={() => setShowCreateForm((prev) => !prev)}
          >
            <Plus size={16} aria-hidden="true" />
            <span>{showCreateForm ? 'Close Form' : 'New Goal'}</span>
          </button>
        </ProtectedAction>
      </header>

      {error && (
        <div className="goals-error-banner negative" role="alert" data-testid="goals-error">
          {error}
        </div>
      )}

      <section className="goals-kpi-grid" aria-label="Financial goals summary">
        <div className="goals-kpi-card">
          <span className="goals-kpi-label">Total Saved</span>
          <strong className="goals-kpi-value fs-privacy-mask" data-testid="goals-total-saved">
            {formatCurrency(summary.totalSaved)}
          </strong>
        </div>
        <div className="goals-kpi-card">
          <span className="goals-kpi-label">Total Target</span>
          <strong className="goals-kpi-value fs-privacy-mask" data-testid="goals-total-target">
            {formatCurrency(summary.totalTarget)}
          </strong>
        </div>
        <div className="goals-kpi-card">
          <span className="goals-kpi-label">Active Goals</span>
          <strong className="goals-kpi-value">{summary.activeCount}</strong>
        </div>
        <div className="goals-kpi-card">
          <span className="goals-kpi-label">Completed</span>
          <strong className="goals-kpi-value positive">{summary.completedCount}</strong>
        </div>
      </section>

      {showCreateForm && (
        <ProtectedAction hide={true}>
          <section className="goals-form-card" aria-label="Create new financial goal">
            <h2 className="goals-form-heading">Create Financial Goal</h2>
            <form
              className="goals-form"
              data-testid="create-goal-form"
              onSubmit={handleCreateGoal}
            >
              <div className="goals-form-grid">
                <div className="goals-field">
                  <label htmlFor="goal-name">Goal Name</label>
                  <input
                    id="goal-name"
                    type="text"
                    required
                    maxLength={100}
                    placeholder="e.g., 6-Month Emergency Fund"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <div className="goals-field">
                  <label htmlFor="goal-category">Category</label>
                  <select
                    id="goal-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                  >
                    {DEFAULT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="goals-field">
                  <label htmlFor="goal-target">Target Amount (EGP)</label>
                  <input
                    id="goal-target"
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={targetAmount}
                    onChange={(e) => setTargetAmount(e.target.value)}
                  />
                </div>
                <div className="goals-field">
                  <label htmlFor="goal-current">Starting Saved (EGP)</label>
                  <input
                    id="goal-current"
                    type="number"
                    min="0"
                    step="0.01"
                    value={currentAmount}
                    onChange={(e) => setCurrentAmount(e.target.value)}
                  />
                </div>
                <div className="goals-field">
                  <label htmlFor="goal-target-date">Target Date (Optional)</label>
                  <input
                    id="goal-target-date"
                    type="date"
                    value={targetDate}
                    onChange={(e) => setTargetDate(e.target.value)}
                  />
                </div>
                <div className="goals-field">
                  <label htmlFor="goal-notes">Notes (Optional)</label>
                  <input
                    id="goal-notes"
                    type="text"
                    maxLength={500}
                    placeholder="Optional milestone notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>
              </div>
              <div className="goals-form-actions">
                <button
                  type="button"
                  className="fs-btn fs-btn-secondary"
                  onClick={() => setShowCreateForm(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="fs-btn fs-btn-primary"
                  disabled={createGuard.isSubmitting}
                  data-testid="submit-create-goal-btn"
                >
                  {createGuard.isSubmitting ? 'Saving…' : 'Save Goal'}
                </button>
              </div>
            </form>
          </section>
        </ProtectedAction>
      )}

      {loading ? (
        <Loading variant="card" text="Loading financial goals…" />
      ) : goals.length === 0 ? (
        <section className="goals-empty-card" data-testid="goals-empty-state">
          <Target size={28} aria-hidden="true" />
          <h2>No financial goals yet</h2>
          <p>Create your first savings target to track progress toward your milestones.</p>
        </section>
      ) : (
        <section className="goals-grid" aria-label="Goals list">
          {goals.map((goal) => {
            const pct = Math.min(100, Math.max(0, Number(goal.progressPct || 0)));
            const isCompleted = goal.status === 'completed';
            const isContributing = contributeGoalId === goal._id;

            return (
              <article
                key={goal._id}
                className="goal-card"
                data-testid={`goal-card-${goal._id}`}
              >
                <div className="goal-card-top">
                  <div>
                    <h2 className="goal-card-name">{goal.name}</h2>
                    <span className="goal-category-chip">{goal.category}</span>
                  </div>
                  <span className={`goal-status-badge ${isCompleted ? 'positive' : ''}`}>
                    {isCompleted && <CheckCircle2 size={13} aria-hidden="true" />}
                    <span>{goal.status}</span>
                  </span>
                </div>

                <div className="goal-amounts-row">
                  <div>
                    <span className="goal-meta-label">Saved</span>
                    <strong className="goal-amount-val fs-privacy-mask">
                      {formatCurrency(goal.currentAmount)}
                    </strong>
                  </div>
                  <div className="goal-amounts-right">
                    <span className="goal-meta-label">Target</span>
                    <strong className="goal-amount-val fs-privacy-mask">
                      {formatCurrency(goal.targetAmount)}
                    </strong>
                  </div>
                </div>

                <div
                  className="goal-progress-track"
                  role="progressbar"
                  aria-label={`${goal.name} progress`}
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="goal-progress-fill"
                    style={{ '--goal-progress': `${pct}%` }}
                  />
                </div>

                <div className="goal-progress-meta">
                  <span className="goal-pct-label">{pct}% complete</span>
                  <span className="goal-date-label">
                    <Calendar size={13} aria-hidden="true" />
                    <span>{formatDate(goal.targetDate)}</span>
                  </span>
                </div>

                {goal.notes && <p className="goal-notes">{goal.notes}</p>}

                <ProtectedAction hide={true}>
                  {isContributing ? (
                    <form
                      className="goal-contribute-form"
                      onSubmit={(e) => handleContribute(e, goal._id)}
                    >
                      <label htmlFor={`contrib-${goal._id}`} className="sr-only">
                        Contribution amount for {goal.name}
                      </label>
                      <input
                        id={`contrib-${goal._id}`}
                        type="number"
                        min="0.01"
                        step="0.01"
                        required
                        placeholder="Amount (EGP)"
                        value={contributeAmount}
                        onChange={(e) => setContributeAmount(e.target.value)}
                      />
                      <button
                        type="submit"
                        className="fs-btn fs-btn-primary"
                        disabled={contributeGuard.isSubmitting}
                        data-testid={`confirm-contribute-${goal._id}`}
                      >
                        Add
                      </button>
                      <button
                        type="button"
                        className="fs-btn fs-btn-secondary"
                        onClick={() => {
                          setContributeGoalId(null);
                          setContributeAmount('');
                        }}
                      >
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <div className="goal-card-actions">
                      {goal.status !== 'archived' && (
                        <button
                          type="button"
                          className="fs-btn fs-btn-secondary"
                          data-testid={`contribute-btn-${goal._id}`}
                          onClick={() => {
                            setContributeGoalId(goal._id);
                            setContributeAmount('');
                          }}
                        >
                          <TrendingUp size={14} aria-hidden="true" />
                          <span>+ Contribute</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="fs-btn fs-btn-secondary goals-delete-btn negative"
                        data-testid={`delete-goal-${goal._id}`}
                        aria-label={`Delete goal ${goal.name}`}
                        onClick={() => setPendingDeleteGoal(goal)}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                        <span>Delete</span>
                      </button>
                    </div>
                  )}
                </ProtectedAction>
              </article>
            );
          })}
        </section>
      )}

      <ConfirmModal
        isOpen={Boolean(pendingDeleteGoal)}
        title="Delete Financial Goal"
        message={
          pendingDeleteGoal
            ? `Are you sure you want to delete "${pendingDeleteGoal.name}"? This action cannot be undone.`
            : ''
        }
        confirmText="Delete Goal"
        variant="danger"
        isLoading={isDeleting}
        onConfirm={handleDeleteGoal}
        onCancel={() => setPendingDeleteGoal(null)}
      />
    </main>
  );
};

export default GoalsPage;
