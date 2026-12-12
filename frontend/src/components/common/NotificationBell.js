// frontend/src/components/common/NotificationBell.js
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Bell, AlertTriangle, Calendar, Clock, CheckCircle2, Check, CheckCheck, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import notificationService from '../../services/notificationService';
import { formatCurrency } from '../../utils/formatters';
import './NotificationBell.css';

function formatShortDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function getItemSignature(item) {
  return `${item.id}:${item.dueDate || ''}:${item.amount ?? ''}`;
}

function readStoredSignatures(storageKey) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s) => typeof s === 'string') : [];
  } catch (_err) {
    return [];
  }
}

function writeStoredSignatures(storageKey, signatures) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(storageKey, JSON.stringify(signatures.slice(-200)));
  } catch (_err) {
    // Ignore storage quota / private-browsing errors
  }
}

const NotificationBell = () => {
  const auth = useAuth?.() || {};
  const userKey = auth?.user?.id || auth?.user?._id || 'default';
  const storageKey = `fs-notifications-read:${userKey}`;

  const [open, setOpen] = useState(false);
  const [data, setData] = useState({ totalCount: 0, overdueCount: 0, items: [] });
  const [readSignatures, setReadSignatures] = useState(() => readStoredSignatures(storageKey));
  const containerRef = useRef(null);

  useEffect(() => {
    setReadSignatures(readStoredSignatures(storageKey));
  }, [storageKey]);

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

  const readSet = useMemo(() => new Set(readSignatures), [readSignatures]);

  const { unreadCount, unreadOverdueCount } = useMemo(() => {
    let unread = 0;
    let overdue = 0;
    for (const item of data.items) {
      if (!readSet.has(getItemSignature(item))) {
        unread += 1;
        if (item.severity === 'overdue') overdue += 1;
      }
    }
    return { unreadCount: unread, unreadOverdueCount: overdue };
  }, [data.items, readSet]);

  const markItemRead = useCallback(
    (item) => {
      const sig = getItemSignature(item);
      setReadSignatures((prev) => {
        if (prev.includes(sig)) return prev;
        const next = [...prev, sig];
        writeStoredSignatures(storageKey, next);
        return next;
      });
    },
    [storageKey]
  );

  const markAllRead = useCallback(() => {
    setReadSignatures((prev) => {
      const merged = new Set(prev);
      for (const item of data.items) {
        merged.add(getItemSignature(item));
      }
      const next = Array.from(merged);
      writeStoredSignatures(storageKey, next);
      return next;
    });
  }, [data.items, storageKey]);

  const badgeText = unreadCount > 99 ? '99+' : String(unreadCount);
  const buttonLabel =
    unreadCount > 0
      ? `Notifications (${unreadCount} unread alerts)`
      : 'Notifications (all caught up)';

  return (
    <div className="notification-bell-wrapper" ref={containerRef}>
      <button
        type="button"
        className={`nav-bell-btn ${unreadOverdueCount > 0 ? 'has-overdue' : ''}`}
        data-testid="notification-bell-btn"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={buttonLabel}
        onClick={() => setOpen((prev) => !prev)}
      >
        <Bell size={16} aria-hidden="true" />
        {unreadCount > 0 && (
          <span
            className={`nav-bell-badge ${unreadOverdueCount > 0 ? 'negative' : ''}`}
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
            <div className="notification-header-actions">
              {unreadCount > 0 && (
                <button
                  type="button"
                  className="notification-mark-all-btn"
                  data-testid="mark-all-read-btn"
                  onClick={markAllRead}
                >
                  <CheckCheck size={14} aria-hidden="true" />
                  <span>Mark all read</span>
                </button>
              )}
              <button
                type="button"
                className="notification-close-btn"
                aria-label="Close notifications"
                onClick={() => setOpen(false)}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="notification-popover-body">
            {data.items.length === 0 ? (
              <div className="notification-empty" data-testid="notification-empty-state">
                <CheckCircle2 size={20} aria-hidden="true" className="positive" />
                <span>All clear — no overdue or upcoming alerts.</span>
              </div>
            ) : (
              <ul className="notification-list">
                {data.items.map((item) => {
                  const isRead = readSet.has(getItemSignature(item));
                  return (
                    <li
                      key={item.id}
                      className={`notification-item ${isRead ? 'is-read' : ''}`}
                      data-testid={`notification-item-${item.id}`}
                    >
                      <Link
                        to={item.link || '/dashboard'}
                        className="notification-item-link"
                        onClick={() => {
                          markItemRead(item);
                          setOpen(false);
                        }}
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
                            {isRead && <span> · Read</span>}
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
                      {!isRead && (
                        <button
                          type="button"
                          className="notification-read-btn"
                          data-testid={`mark-read-${item.id}`}
                          aria-label={`Mark ${item.title} as read`}
                          title="Mark as read"
                          onClick={() => markItemRead(item)}
                        >
                          <Check size={14} aria-hidden="true" />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default NotificationBell;
