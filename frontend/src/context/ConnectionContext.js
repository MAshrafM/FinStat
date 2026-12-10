// frontend/src/context/ConnectionContext.js
import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import { BASE_API_URL } from '../config/api';

const BACKOFF_SCHEDULE_MS = [3000, 6000, 12000, 24000, 30000];
const HEALTH_PROBE_TIMEOUT_MS = 5000;
const MIN_OUTAGE_FOR_RESTORED_NOTICE_MS = 2000;
const RESTORED_BANNER_DURATION_MS = 3000;

const ConnectionContext = createContext(null);

export const ConnectionProvider = ({ children }) => {
  const initialOnline =
    typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
      ? navigator.onLine
      : true;

  const [status, setStatus] = useState(initialOnline ? 'online' : 'degraded');
  const [showRestored, setShowRestored] = useState(false);
  const [isProbing, setIsProbing] = useState(false);

  const statusRef = useRef(status);
  statusRef.current = status;

  const degradedSinceRef = useRef(initialOnline ? null : Date.now());
  const attemptRef = useRef(0);
  const probeTimerRef = useRef(null);
  const restoredTimerRef = useRef(null);
  const activeProbeAbortRef = useRef(null);
  const isMountedRef = useRef(true);

  const clearProbeTimer = useCallback(() => {
    if (probeTimerRef.current) {
      clearTimeout(probeTimerRef.current);
      probeTimerRef.current = null;
    }
  }, []);

  const clearRestoredTimer = useCallback(() => {
    if (restoredTimerRef.current) {
      clearTimeout(restoredTimerRef.current);
      restoredTimerRef.current = null;
    }
  }, []);

  const abortActiveProbe = useCallback(() => {
    if (activeProbeAbortRef.current) {
      activeProbeAbortRef.current.abort();
      activeProbeAbortRef.current = null;
    }
  }, []);

  const markOnline = useCallback(() => {
    clearProbeTimer();
    abortActiveProbe();
    attemptRef.current = 0;

    const wasDegraded = statusRef.current !== 'online';
    const outageDuration = degradedSinceRef.current ? Date.now() - degradedSinceRef.current : 0;
    degradedSinceRef.current = null;

    if (!isMountedRef.current) return;
    setStatus('online');
    setIsProbing(false);

    if (wasDegraded && outageDuration >= MIN_OUTAGE_FOR_RESTORED_NOTICE_MS) {
      clearRestoredTimer();
      setShowRestored(true);
      restoredTimerRef.current = setTimeout(() => {
        if (isMountedRef.current) {
          setShowRestored(false);
        }
      }, RESTORED_BANNER_DURATION_MS);
    }
  }, [clearProbeTimer, abortActiveProbe, clearRestoredTimer]);

  const probeHealthRef = useRef(null);

  const scheduleNextProbe = useCallback(() => {
    clearProbeTimer();
    if (typeof document !== 'undefined' && document.hidden) {
      return;
    }
    const idx = Math.min(attemptRef.current, BACKOFF_SCHEDULE_MS.length - 1);
    const delay = BACKOFF_SCHEDULE_MS[idx];
    probeTimerRef.current = setTimeout(() => {
      if (probeHealthRef.current) {
        probeHealthRef.current();
      }
    }, delay);
  }, [clearProbeTimer]);

  /**
   * Probes GET /api/health using raw window.fetch() directly (never apiClient)
   * with a 5s AbortController timeout so failing probes never trigger event recursion.
   */
  const probeHealth = useCallback(async () => {
    if (!isMountedRef.current) return false;
    if (typeof document !== 'undefined' && document.hidden) return false;

    clearProbeTimer();
    abortActiveProbe();

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    activeProbeAbortRef.current = controller;
    const timeoutId = controller
      ? setTimeout(() => controller.abort(), HEALTH_PROBE_TIMEOUT_MS)
      : null;

    setStatus('reconnecting');
    setIsProbing(true);

    try {
      const healthUrl = `${BASE_API_URL}/health`;
      const fetchFn = typeof window !== 'undefined' && window.fetch ? window.fetch : fetch;
      const res = await fetchFn(healthUrl, {
        method: 'GET',
        cache: 'no-store',
        signal: controller ? controller.signal : undefined,
      });

      if (timeoutId) clearTimeout(timeoutId);
      activeProbeAbortRef.current = null;

      if (res && res.ok) {
        markOnline();
        return true;
      }
    } catch (_err) {
      if (timeoutId) clearTimeout(timeoutId);
      activeProbeAbortRef.current = null;
    }

    if (!isMountedRef.current) return false;
    setIsProbing(false);
    setStatus('degraded');
    attemptRef.current += 1;
    scheduleNextProbe();
    return false;
  }, [clearProbeTimer, abortActiveProbe, markOnline, scheduleNextProbe]);

  probeHealthRef.current = probeHealth;

  const markDegraded = useCallback(() => {
    clearRestoredTimer();
    if (isMountedRef.current) {
      setShowRestored(false);
    }

    if (statusRef.current === 'online') {
      degradedSinceRef.current = Date.now();
      attemptRef.current = 0;
      if (isMountedRef.current) {
        setStatus('degraded');
      }
      scheduleNextProbe();
    } else if (!probeTimerRef.current && !activeProbeAbortRef.current) {
      scheduleNextProbe();
    }
  }, [clearRestoredTimer, scheduleNextProbe]);

  const retryNow = useCallback(() => {
    attemptRef.current = 0;
    return probeHealth();
  }, [probeHealth]);

  useEffect(() => {
    isMountedRef.current = true;

    const handleOffline = () => markDegraded();
    const handleOnline = () => {
      if (statusRef.current !== 'online') {
        retryNow();
      }
    };
    const handleDegradedEvent = () => markDegraded();
    const handleRestoredEvent = () => {
      if (statusRef.current !== 'online') {
        markOnline();
      }
    };
    const handleVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      if (document.hidden) {
        clearProbeTimer();
      } else if (statusRef.current !== 'online') {
        scheduleNextProbe();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('offline', handleOffline);
      window.addEventListener('online', handleOnline);
      window.addEventListener('app:connection-degraded', handleDegradedEvent);
      window.addEventListener('app:connection-restored', handleRestoredEvent);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    if (!initialOnline) {
      scheduleNextProbe();
    }

    return () => {
      isMountedRef.current = false;
      clearProbeTimer();
      clearRestoredTimer();
      abortActiveProbe();
      if (typeof window !== 'undefined') {
        window.removeEventListener('offline', handleOffline);
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('app:connection-degraded', handleDegradedEvent);
        window.removeEventListener('app:connection-restored', handleRestoredEvent);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [
    initialOnline,
    markDegraded,
    markOnline,
    retryNow,
    clearProbeTimer,
    clearRestoredTimer,
    abortActiveProbe,
    scheduleNextProbe,
  ]);

  const value = useMemo(
    () => ({
      status,
      isOnline: status === 'online',
      isProbing,
      showRestored,
      retryNow,
      markDegraded,
      markOnline,
    }),
    [status, isProbing, showRestored, retryNow, markDegraded, markOnline]
  );

  return <ConnectionContext.Provider value={value}>{children}</ConnectionContext.Provider>;
};

const fallbackConnection = {
  status: 'online',
  isOnline: true,
  isProbing: false,
  showRestored: false,
  retryNow: () => Promise.resolve(true),
  markDegraded: () => {},
  markOnline: () => {},
};

export const useConnection = () => {
  const ctx = useContext(ConnectionContext);
  return ctx || fallbackConnection;
};

export default ConnectionContext;
