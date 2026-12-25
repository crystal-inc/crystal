import { useCallback, useEffect, useMemo, useRef } from 'react';

export interface HoverIntentBindings {
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onFocus: () => void;
  onBlur: () => void;
}

/**
 * How long the pointer settles on something before hovering it acts: one value for every
 * hover intent in the app, so they all feel alike.
 */
export const HOVER_INTENT_MS = 120;

/**
 * Intent-delayed hover handler: fires `callback` after the user has settled
 * on an element for `delayMs`. Cancels on `pointerleave` / `blur` so a cursor
 * sweep through a long list never triggers the callback for every row.
 *
 * Mirrors the intent-on-hover pattern used by mature font pickers and the
 * "prerender on hover" technique. 100–150 ms is the sweet spot: short enough
 * to feel responsive when the user actually settles, long enough to suppress
 * sweep noise.
 *
 * Focus mirrors enter (so keyboard arrow-key navigation fires the same
 * intent), blur mirrors leave. Unmount cancels any pending timer.
 *
 * The returned bindings are stable references: safe to spread into element
 * props without forcing re-render of the consuming row component.
 */
export function useHoverIntent(
  callback: () => void,
  delayMs: number,
): HoverIntentBindings {
  const timerRef = useRef<number | null>(null);
  // Read the latest callback via a ref so the bindings stay reference-stable:
  // consumers spreading them into a memo'd row component then aren't
  // re-rendered when only `callback` identity changes.
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  const start = useCallback(() => {
    if (timerRef.current !== null) return;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      callbackRef.current();
    }, delayMs);
  }, [delayMs]);

  const cancel = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // Cancel on unmount so a pending timer doesn't fire on a torn-down owner.
  useEffect(() => cancel, [cancel]);

  // Memoize the bindings object so spreading the result into a memo'd row
  // doesn't bust memoization every render. The inner handlers are already
  // useCallback-stable, so the memo deps are just `start`/`cancel`.
  return useMemo(
    () => ({
      onPointerEnter: start,
      onPointerLeave: cancel,
      onFocus: start,
      onBlur: cancel,
    }),
    [start, cancel],
  );
}
