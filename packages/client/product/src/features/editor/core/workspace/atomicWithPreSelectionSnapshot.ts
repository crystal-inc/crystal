import { atomicWithStackItemMeta, type WorkspaceDoc } from '@repo/workspace';
import {
  SELECTION_KEY,
  SKIP_GLOBAL_SELECTION_KEY,
  type SelectionSnapshot,
} from '@/features/editor/core/workspace/selectionSnapshot';

/**
 * Selection-aware specialization of `atomicWithStackItemMeta`. Stamps a
 * caller-supplied PRE-write selection snapshot onto the atomic's undo
 * stack item, AND raises `SKIP_GLOBAL_SELECTION_KEY` so the global
 * sidecar (`useUndoSelectionSidecar`) skips its default POST-write
 * capture.
 *
 * Use when an atomic's pre- and post-write `selectedIds` differ AND
 * undoing should restore the PRE-write state. Concrete pattern: surface
 * code calls `exitEditing()` (sync Zustand flip + microtask atomic) and
 * THEN updates selection from a downstream click handler — the
 * post-write snapshot would land on the click target instead of the
 * original editing target. Stamping pre-state means Cmd+Z lands
 * selection back on the editing target (matches the convention used by
 * mature design tools for undo of delete-empty-text).
 *
 * Other future use cases (not yet wired):
 *   - "Delete selection" atomic — pre-state selectedIds, so undo
 *     re-selects the restored nodes.
 *   - "Wrap in frame/section" — selection jumps to the wrapper post-
 *     write; pre-state should restore selection to the wrapped children.
 *   - "Unwrap/ungroup" — symmetric: pre-state restores selection to the
 *     container, not the promoted children.
 *   - "Create via tool" — pre-state restores whatever was selected
 *     before the create.
 *   - "Duplicate" — pre-state restores selection to the originals,
 *     not the clones.
 */
export function atomicWithPreSelectionSnapshot<T>(
  doc: WorkspaceDoc,
  label: string,
  preState: SelectionSnapshot,
  fn: () => T | Promise<T>,
): Promise<T> {
  return atomicWithStackItemMeta(
    doc,
    label,
    (meta) => {
      meta.set(SKIP_GLOBAL_SELECTION_KEY, true);
      meta.set(SELECTION_KEY, preState);
    },
    fn,
  );
}
