// frontend/src/hooks/useSubmitGuard.js
import { useRef, useState, useCallback } from 'react';

function generateUuidV4() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function isRetryableSubmissionError(err) {
  const status = err?.status ?? err?.response?.status;
  return status === 0 || status === 408 || status === 409 || Boolean(err?.isNetworkError);
}

/**
 * Prevents double-submit on financial forms/modals using a synchronous ref lock
 * and generates a per-attempt UUID Idempotency-Key header.
 *
 * - Reuses the same Idempotency-Key across transient retries (network/408/409).
 * - Resets the key on success, non-retryable 4xx errors, or explicit `resetKey()`.
 */
export function useSubmitGuard() {
  const isSubmittingRef = useRef(false);
  const idempotencyKeyRef = useRef(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const resetKey = useCallback(() => {
    idempotencyKeyRef.current = null;
  }, []);

  const runWithGuard = useCallback(async (fn) => {
    if (isSubmittingRef.current) {
      return undefined;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = generateUuidV4();
    }
    const currentKey = idempotencyKeyRef.current;

    try {
      const result = await fn({ idempotencyKey: currentKey });
      idempotencyKeyRef.current = null;
      return result;
    } catch (err) {
      if (!isRetryableSubmissionError(err)) {
        idempotencyKeyRef.current = null;
      }
      throw err;
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  }, []);

  return {
    isSubmitting,
    runWithGuard,
    resetKey,
  };
}

export default useSubmitGuard;
