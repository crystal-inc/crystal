import { useRef } from 'react';
import { generateId } from '@repo/shared';

interface HasReferenceId {
  referenceId?: string;
}

/**
 * Stable React keys for a collection (fills / strokes / effects) whose items may
 * gain a `referenceId` mid-life.
 *
 * The trap: keying a list row on `item.referenceId ?? index` REMOUNTS the row at
 * the moment an item's `referenceId` flips from absent → present (e.g. the first
 * time a value-source entry is written to it — binding a variable, or adding a
 * color modifier). A remount destroys the row's local state — which closes an
 * open color-picker popover the instant the user adds a modifier from inside it.
 *
 * This hook returns one stable key per item, in array order. Each position's key
 * is decided ONCE (the first render the position exists) and never changes for
 * this component's lifetime:
 *  - If the item had a `referenceId` on first sight, that id is the key.
 *  - Otherwise a generated key is cached for the position and KEPT even after the
 *    item later gains a `referenceId` — so the row never remounts on the absent →
 *    present transition.
 *
 * Append reuses prior positions' keys; a removed tail drops its cached entry.
 *
 * Companion to `useStableTargetKey` (which stabilises the BindingTarget itemKey);
 * this stabilises the React render key.
 */
export function useStableCollectionKeys(items: readonly HasReferenceId[]): string[] {
  // The committed key per position, decided once and never changed.
  const keysRef = useRef<string[]>([]);
  const keys = keysRef.current;

  // Drop cached keys for positions that no longer exist (collection shrank).
  if (keys.length > items.length) keys.length = items.length;

  return items.map((item, i) => {
    if (!keys[i]) keys[i] = item.referenceId ?? generateId();
    return keys[i]!;
  });
}
