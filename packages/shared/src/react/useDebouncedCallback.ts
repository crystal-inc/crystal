import { useRef, useCallback } from 'react';
import { useMountEffect } from './useMountEffect';

/**
 * Returns `{ trigger, flush, cancel }` for managing a single debounced
 * timer over a stable callback. The latest callback closure is always
 * invoked (no stale-callback risk). Unmount cancels by default. Durable UI
 * preferences can opt in to flushing only a pending change on unmount.
 *
 *   - `trigger()`: (re)schedule. Each call resets the countdown.
 *   - `flush()`: fire immediately, clearing any pending timer.
 *   - `cancel()`: clear pending timer without firing.
 */
export function useDebouncedCallback(
  callback: () => void,
  delay: number,
  { flushOnUnmount = false }: { flushOnUnmount?: boolean } = {},
) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  const cancel = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const flush = useCallback(() => {
    cancel();
    callbackRef.current();
  }, [cancel]);

  const trigger = useCallback(() => {
    cancel();
    timerRef.current = setTimeout(flush, delay);
  }, [cancel, flush, delay]);

  useMountEffect(() => () => {
    if (flushOnUnmount && timerRef.current !== null) flush();
    else cancel();
  });

  return { trigger, flush, cancel };
}
