import type { WorkspaceDoc } from '@repo/workspace';
import {
  SELECTION_KEY,
  type SelectionSnapshot,
} from '@/features/editor/core/workspace/selectionSnapshot';

/**
 * Run a `doc.atomic(label, fn)` and override the resulting stack item's
 * selection-sidecar meta with a pre-write snapshot.
 *
 * Why this exists: the global `useUndoSelectionSidecar` captures CURRENT
 * (post-write) selection on `stack-item-added`. That's correct for the
 * majority of operations where pre and post selection are identical, but
 * wrong for atomics that themselves change the editing/selection state —
 * undo of such an atomic should restore the state BEFORE the write, not
 * after. The editing-mode entry / exit + empty-text cleanup all fall into
 * this category: undoing them must roll selection (and editing.nodeId) back
 * to the pre-atomic moment.
 *
 * Wins the race against the global sidecar because listener invocation
 * follows registration order — the global listener is installed once at
 * editor root (mount-effect), this listener is installed per-call AFTER
 * that, so it runs second and overrides the meta the global one wrote.
 *
 * Safety belt: `finally { off() }` covers the case where the atomic body
 * produced no tracked Yjs writes, so no `stack-item-added` ever fired and
 * the one-shot listener didn't self-unsubscribe. Without the finally the
 * listener would leak and override the NEXT atomic's stack item with stale
 * pre-state.
 */
export async function atomicWithPreSelectionSnapshot<T>(
  doc: WorkspaceDoc,
  label: string,
  preState: SelectionSnapshot,
  fn: () => T | Promise<T>,
): Promise<T> {
  let didOverride = false;
  const off = doc.undo.on('stack-item-added', (event) => {
    if (didOverride) return;
    didOverride = true;
    event.stackItem.meta.set(SELECTION_KEY, preState);
    off();
  });
  try {
    return await doc.atomic(label, fn);
  } finally {
    off();
  }
}
