// frontend/src/pages/goals/__tests__/NotificationsAndGoals.test.js
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { axe, toHaveNoViolations } from 'jest-axe';
import NotificationBell from '../../../components/common/NotificationBell';

expect.extend(toHaveNoViolations);
import GoalsPage from '../GoalsPage';
import notificationService from '../../../services/notificationService';
import goalService from '../../../services/goalService';

let mockCanModify = true;

jest.mock('../../../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', username: 'manager1', role: mockCanModify ? 'manager' : 'viewer' },
    role: mockCanModify ? 'manager' : 'viewer',
  }),
  useCanModify: () => ({
    canModify: mockCanModify,
    isViewer: !mockCanModify,
  }),
}));

jest.mock('../../../services/notificationService', () => ({
  __esModule: true,
  default: {
    getUpcomingNotifications: jest.fn(),
  },
}));

jest.mock('../../../services/goalService', () => ({
  __esModule: true,
  default: {
    getGoals: jest.fn(),
    createGoal: jest.fn(),
    contributeToGoal: jest.fn(),
    deleteGoal: jest.fn(),
  },
}));

describe('Phase A2-8c-2: NotificationBell & GoalsPage (R2, R4, NFR2, NFR3)', () => {
  beforeEach(() => {
    mockCanModify = true;
    window.localStorage.clear();
    jest.clearAllMocks();
  });

  test('NotificationBell renders alert badge, opens accessible popover with deep-links & privacy mask, closes on Escape, and passes jest-axe', async () => {
    notificationService.getUpcomingNotifications.mockResolvedValue({
      days: 7,
      totalCount: 2,
      overdueCount: 1,
      items: [
        {
          id: 'bill-1',
          type: 'recurring_bill',
          severity: 'overdue',
          title: 'Overdue bill: Fiber Internet',
          subtitle: 'Utilities',
          amount: 450,
          dueDate: '2026-12-10T00:00:00.000Z',
          link: '/expenditures/bills',
        },
        {
          id: 'cert-1',
          type: 'certificate',
          severity: 'upcoming',
          title: 'Certificate maturing: NBE CD',
          subtitle: 'Bank Certificate',
          amount: 100000,
          dueDate: '2026-12-20T00:00:00.000Z',
          link: '/certificates/507f1f77bcf86cd799439011',
        },
      ],
    });

    const { container } = render(
      <MemoryRouter>
        <NotificationBell />
      </MemoryRouter>
    );

    const badge = await screen.findByTestId('notification-bell-badge');
    expect(badge).toHaveTextContent('2');

    const bellBtn = screen.getByTestId('notification-bell-btn');
    fireEvent.click(bellBtn);

    expect(screen.getByTestId('notification-popover')).toBeInTheDocument();
    expect(screen.getByText('Overdue bill: Fiber Internet')).toBeInTheDocument();

    const links = screen.getAllByRole('link');
    expect(links[0]).toHaveAttribute('href', '/expenditures/bills');
    expect(links[1]).toHaveAttribute('href', '/certificates/507f1f77bcf86cd799439011');
    expect(screen.getByText(/450/)).toHaveClass('fs-privacy-mask');

    expect(await axe(container)).toHaveNoViolations();

    // Mark single item as read -> unread count drops from 2 to 1
    fireEvent.click(screen.getByTestId('mark-read-bill-1'));
    expect(screen.getByTestId('notification-bell-badge')).toHaveTextContent('1');
    expect(screen.getByTestId('notification-item-bill-1')).toHaveClass('is-read');

    // Mark all read -> badge disappears completely
    fireEvent.click(screen.getByTestId('mark-all-read-btn'));
    expect(screen.queryByTestId('notification-bell-badge')).not.toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('notification-popover')).not.toBeInTheDocument();
  });

  test('GoalsPage renders KPIs and goal cards, creates & contributes with Idempotency-Key, and passes jest-axe', async () => {
    goalService.getGoals.mockResolvedValue({
      goals: [
        {
          _id: 'g1',
          name: 'Emergency Fund',
          category: 'Emergency Fund',
          targetAmount: 100000,
          currentAmount: 40000,
          progressPct: 40,
          status: 'active',
          targetDate: '2027-06-01T00:00:00.000Z',
          notes: 'Liquid reserve',
        },
      ],
      summary: {
        totalTarget: 100000,
        totalSaved: 40000,
        activeCount: 1,
        completedCount: 0,
      },
    });
    goalService.createGoal.mockResolvedValue({ _id: 'g2' });
    goalService.contributeToGoal.mockResolvedValue({ _id: 'g1', progressPct: 50 });

    const { container } = render(
      <MemoryRouter>
        <GoalsPage />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('goal-card-g1')).toBeInTheDocument();
    expect(screen.getByText('40% complete')).toBeInTheDocument();
    expect(screen.getByTestId('goals-total-saved')).toHaveClass('fs-privacy-mask');
    expect(screen.getByTestId('goals-total-target')).toHaveClass('fs-privacy-mask');

    // Create a new goal with Idempotency-Key
    fireEvent.click(screen.getByTestId('toggle-create-goal-btn'));
    fireEvent.change(screen.getByLabelText(/Goal Name/i), { target: { value: 'New Laptop' } });
    fireEvent.change(screen.getByLabelText(/Target Amount/i), { target: { value: '60000' } });
    fireEvent.click(screen.getByTestId('submit-create-goal-btn'));

    await waitFor(() => {
      expect(goalService.createGoal).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'New Laptop', targetAmount: 60000 }),
        expect.objectContaining({
          headers: expect.objectContaining({ 'Idempotency-Key': expect.any(String) }),
        })
      );
    });

    // Contribute to existing goal with Idempotency-Key
    fireEvent.click(screen.getByTestId('contribute-btn-g1'));
    fireEvent.change(screen.getByPlaceholderText('Amount (EGP)'), { target: { value: '10000' } });
    fireEvent.click(screen.getByTestId('confirm-contribute-g1'));

    await waitFor(() => {
      expect(goalService.contributeToGoal).toHaveBeenCalledWith(
        'g1',
        10000,
        expect.objectContaining({
          headers: expect.objectContaining({ 'Idempotency-Key': expect.any(String) }),
        })
      );
    });

    expect(await axe(container)).toHaveNoViolations();
  });

  test('GoalsPage hides create, contribute, and delete actions for read-only viewers', async () => {
    mockCanModify = false;
    goalService.getGoals.mockResolvedValue({
      goals: [
        {
          _id: 'g1',
          name: 'Emergency Fund',
          category: 'Emergency Fund',
          targetAmount: 100000,
          currentAmount: 40000,
          progressPct: 40,
          status: 'active',
        },
      ],
      summary: { totalTarget: 100000, totalSaved: 40000, activeCount: 1, completedCount: 0 },
    });

    render(
      <MemoryRouter>
        <GoalsPage />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('goal-card-g1')).toBeInTheDocument();
    expect(screen.queryByTestId('toggle-create-goal-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contribute-btn-g1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('delete-goal-g1')).not.toBeInTheDocument();
  });

  test('[W1b T2-2] GoalsPage gates delete behind ConfirmModal (cancel = 0 calls, confirm = 1 call)', async () => {
    goalService.getGoals.mockResolvedValue({
      goals: [
        {
          _id: 'g1',
          name: 'Emergency Fund',
          category: 'Emergency Fund',
          targetAmount: 100000,
          currentAmount: 40000,
          progressPct: 40,
          status: 'active',
        },
      ],
      summary: { totalTarget: 100000, totalSaved: 40000, activeCount: 1, completedCount: 0 },
    });
    goalService.deleteGoal.mockResolvedValue({ success: true });

    render(
      <MemoryRouter>
        <GoalsPage />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('goal-card-g1')).toBeInTheDocument();

    // First click opens ConfirmModal without deleting
    fireEvent.click(screen.getByTestId('delete-goal-g1'));
    expect(goalService.deleteGoal).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Cancel closes modal with 0 delete calls
    fireEvent.click(screen.getByRole('button', { name: /Cancel/i }));
    expect(goalService.deleteGoal).not.toHaveBeenCalled();

    // Re-open and confirm -> calls deleteGoal once
    fireEvent.click(screen.getByTestId('delete-goal-g1'));
    fireEvent.click(screen.getByRole('button', { name: /^Delete Goal$/i }));
    await waitFor(() => {
      expect(goalService.deleteGoal).toHaveBeenCalledTimes(1);
    });
    expect(goalService.deleteGoal).toHaveBeenCalledWith('g1');
  });
});
