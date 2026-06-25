import { useState } from 'react';
import { generateId } from '@repo/shared';

/**
 * Stable item-key for a collection item (fill / stroke / effect) that may or
 * may not yet have a `referenceId`.
 *
 * - When the item has a `referenceId`, that id is returned unchanged.
 * - When it doesn't, a fallback id is generated ONCE (lazy `useState`
 *   initializer) and stays constant for this component's lifetime — so every
 *   render produces the SAME key, keeping `BindingTarget` lookups stable.
 *
 * Binding the item stamps this same fallback id onto the item as its
 * `referenceId`, so the key is identical before and after the bind — no churn.
 * (A `useState` lazy init is React's idiomatic "stable generated id"; a `useRef`
 * written during render is not — refs must not be read or written while
 * rendering.)
 *
 * Must be called from a stable per-item component (e.g. `<FillRow>`), never in
 * a loop over an array, per the rules of hooks.
 */
export function useStableTargetKey(referenceId: string | undefined): string {
  const [fallback] = useState(generateId);
  return referenceId ?? fallback;
}
