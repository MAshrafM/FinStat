// frontend/src/hooks/__tests__/useSubmitGuard.test.js
import { renderHook, act } from '@testing-library/react';
import { useSubmitGuard } from '../useSubmitGuard';

describe('useSubmitGuard', () => {
  it('blocks concurrent same-tick submissions and resets isSubmitting afterward', async () => {
    const { result } = renderHook(() => useSubmitGuard());
    let resolveFn;
    const fn = jest.fn(
      () =>
        new Promise((resolve) => {
          resolveFn = resolve;
        })
    );

    let p1;
    let p2;
    act(() => {
      p1 = result.current.runWithGuard(fn);
      p2 = result.current.runWithGuard(fn);
    });

    expect(fn).toHaveBeenCalledTimes(1);
    expect(result.current.isSubmitting).toBe(true);

    await act(async () => {
      resolveFn('ok');
      await Promise.all([p1, p2]);
    });

    expect(result.current.isSubmitting).toBe(false);
  });

  it('reuses Idempotency-Key on transient 408/network error and rotates after success or 400', async () => {
    const { result } = renderHook(() => useSubmitGuard());
    const keys = [];

    // 1. Transient timeout error (408) -> keeps key
    await act(async () => {
      await expect(
        result.current.runWithGuard(async ({ idempotencyKey }) => {
          keys.push(idempotencyKey);
          const err = new Error('Timeout');
          err.status = 408;
          throw err;
        })
      ).rejects.toThrow('Timeout');
    });

    // 2. Retry succeeds -> reuses same key, then resets
    await act(async () => {
      await result.current.runWithGuard(async ({ idempotencyKey }) => {
        keys.push(idempotencyKey);
        return 'done';
      });
    });

    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);

    // 3. Next submission gets a fresh key; non-retryable 400 resets key
    await act(async () => {
      await expect(
        result.current.runWithGuard(async ({ idempotencyKey }) => {
          keys.push(idempotencyKey);
          const err = new Error('Validation failed');
          err.status = 400;
          throw err;
        })
      ).rejects.toThrow('Validation failed');
    });

    await act(async () => {
      await result.current.runWithGuard(async ({ idempotencyKey }) => {
        keys.push(idempotencyKey);
        return 'done2';
      });
    });

    expect(keys[2]).not.toBe(keys[0]);
    expect(keys[3]).not.toBe(keys[2]);
  });
});
