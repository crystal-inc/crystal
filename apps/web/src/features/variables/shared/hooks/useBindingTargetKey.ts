import { useRef } from 'react';
import { generateId } from '@repo/shared/utils/id';

/**
 * Stable item-key for a collection item (fill / stroke / effect) that may
 * or may not yet have a `referenceId`.
 *
 * - When the item has a `referenceId`, that id is returned unchanged.
 * - When it doesn't, a fresh id is generated on first call and cached for
 *   the lifetime of this component — so every render produces the SAME
 *   key, which keeps `BindingTarget` lookups stable between renders.
 * - When the item gains a `referenceId` (e.g. user just bound a variable),
 *   the hook switches to the real id and forgets the cached fallback, so
 *   the next detach/rebind cycle starts fresh.
 *
 * Must be called from a stable per-item component (e.g. `<FillRow>`)
 * because it uses `useRef` — calling it in a loop over an array breaks
 * React's rules of hooks.
 */
export function useBindingTargetKey(referenceId: string | undefined): string {
  const fallbackRef = useRef<string | null>(null);
  if (referenceId) {
    // Real id took over — drop any cached fallback so a later unbind
    // regenerates a fresh id on the next bind.
    fallbackRef.current = null;
    return referenceId;
  }
  if (!fallbackRef.current) {
    fallbackRef.current = generateId();
  }
  return fallbackRef.current;
}
