import type { WorkspaceDoc } from '@repo/workspace';
import {
  SELECTION_KEY,
  SKIP_GLOBAL_SELECTION_KEY,
  type SelectionSnapshot,
} from '@/features/editor/core/workspace/selectionSnapshot';

/**
 * Run a `doc.atomic(label, fn)` and stamp the resulting stack item's
 * selection-sidecar meta with a pre-write snapshot.
 *
 * Why this exists: the global `useUndoSelectionSidecar` writes CURRENT
 * (post-write) selection on `stack-item-added`. That's correct for the
 * majority of operations where pre and post selection are identical, but
 * wrong for atomics that themselves change selection — undoing them must
 * roll selection back to the PRE-write moment (Figma-style undo of "exit
 * editing + delete empty text" → restore selection to the deleted node).
 *
 * Coordination with the global sidecar is data-driven, not order-dependent.
 * Our listener stamps:
 *   1. `SKIP_GLOBAL_SELECTION_KEY = true` — the global sidecar reads this
 *      and skips its default POST-state capture.
 *   2. `SELECTION_KEY = preState` — our pre-write snapshot.
 * Regardless of which listener fires first, the final meta state is
 * `{ skipGlobal: true, selectionSnapshot: preState }` — the global sidecar
 * never overwrites because it explicitly bails on the skip flag.
 *
 * Safety belt: `finally { off() }` covers the case where the atomic body
 * produced no tracked Yjs writes, so no `stack-item-added` ever fired and
 * the one-shot listener didn't self-unsubscribe. Without the finally the
 * listener would leak and stamp the NEXT atomic's stack item with stale
 * pre-state.
 */
export async function atomicWithPreSelectionSnapshot<T>(
  doc: WorkspaceDoc,
  label: string,
  preState: SelectionSnapshot,
  fn: () => T | Promise<T>,
): Promise<T> {
  let didStamp = false;
  const off = doc.undo.on('stack-item-added', (event) => {
    if (didStamp) return;
    didStamp = true;
    event.stackItem.meta.set(SKIP_GLOBAL_SELECTION_KEY, true);
    event.stackItem.meta.set(SELECTION_KEY, preState);
    off();
  });
  try {
    return await doc.atomic(label, fn);
  } finally {
    off();
  }
}
