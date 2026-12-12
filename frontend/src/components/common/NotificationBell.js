// frontend/src/components/common/NotificationBell.js
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Bell, AlertTriangle, Calendar, Clock, CheckCircle2, X } from 'lucide-react';
import notificationService from '../../services/notificationService';
import { formatCurrency } from '../../utils/formatters';
import './NotificationBell.css';

function formatShortDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

const NotificationBell = () => {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState({ totalCount: 0, overdueCount: 0, items: [] });
  const containerRef = useRef(null);

  const loadNotifications = useCallback(async (signal) => {
    if (typeof notificationService?.getUpcomingNotifications !== 'function') {
      return;
    }
    try {
      const result = await notificationService.getUpcomingNotifications(7, { signal });
      if (!signal?.aborted && result) {
        setData({
          totalCount: Number(result.totalCount || 0),
          overdueCount: Number(result.overdueCount || 0),
          items: Array.isArray(result.items) ? result.items : [],
        });
      }
    } catch (_err) {
      // Silently ignore background fetch errors so Navbar remains resilient
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadNotifications(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadNotifications]);

  useEffect(() => {
    if (!open) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    const handlePointerDown = (event) => {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setOpen(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open]);

  const badgeText = data.totalCount > 99 ? '99+' : String(data.totalCount);
  const buttonLabel =
    data.totalCount > 0
      ? `Notifications (${data.totalCount} upcoming or overdue alerts)`
      : 'Notifications (no upcoming alerts)';

  return (
    <div className="notification-bell-wrapper" ref={containerRef}>
      <button
        type="button"
        className={`nav-bell-btn ${data.overdueCount > 0 ? 'has-overdue' : ''}`}
        data-testid="notification-bell-btn"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={buttonLabel}
        onClick={() => setOpen((prev) => !prev)}
      >
        <Bell size={16} aria-hidden="true" />
        {data.totalCount > 0 && (
          <span
            className={`nav-bell-badge ${data.overdueCount > 0 ? 'negative' : ''}`}
            data-testid="notification-bell-badge"
          >
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <div
          className="notification-popover"
          role="dialog"
          aria-label="Upcoming financial notifications"
          data-testid="notification-popover"
        >
          <div className="notification-popover-header">
            <div>
              <h2 className="notification-popover-title">Alerts &amp; Due Dates</h2>
              <p className="notification-popover-subtitle">
                Next 7 days · Certificates (30d) · Aged loans (60d+)
              </p>
            </div>
            <button
              type="button"
              className="notification-close-btn"
              aria-label="Close notifications"
              onClick={() => setOpen(false)}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>

          <div className="notification-popover-body">
            {data.items.length === 0 ? (
              <div className="notification-empty" data-testid="notification-empty-state">
                <CheckCircle2 size={20} aria-hidden="true" className="positive" />
                <span>All clear — no overdue or upcoming alerts.</span>
              </div>
            ) : (
              <ul className="notification-list">
                {data.items.map((item) => (
                  <li key={item.id} className="notification-item">
                    <Link
                      to={item.link || '/dashboard'}
                      className="notification-item-link"
                      onClick={() => setOpen(false)}
                    >
                      <span className="notification-item-icon" aria-hidden="true">
                        {item.severity === 'overdue' ? (
                          <AlertTriangle size={15} className="negative" />
                        ) : item.severity === 'info' ? (
                          <Clock size={15} />
                        ) : (
                          <Calendar size={15} />
                        )}
                      </span>
                      <span className="notification-item-content">
                        <span className="notification-item-title">{item.title}</span>
                        <span className="notification-item-meta">
                          <span>{item.subtitle}</span>
                          {item.dueDate && <span> · {formatShortDate(item.dueDate)}</span>}
                        </span>
                      </span>
                      {typeof item.amount === 'number' && (
                        <span
                          className={`notification-item-amount fs-privacy-mask ${
                            item.severity === 'overdue' ? 'negative' : ''
                          }`}
                        >
                          {formatCurrency(item.amount)}
                        </span>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default NotificationBell;
