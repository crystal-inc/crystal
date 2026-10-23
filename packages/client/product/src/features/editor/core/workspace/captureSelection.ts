import { useSelectionStore } from '@/features/editor/core/stores/selection';
import type { SelectionSnapshot } from '@/features/editor/core/workspace/selectionSnapshot';
import { captureSceneSelection } from '@/features/editor/core/selection/sceneSelection';

/**
 * Read canvas selection state into a snapshot for the undo sidecar.
 *
 * Used by:
 *   1. `useUndoSelectionSidecar` — stamps each new undo-stack item with
 *      the selection state at write time so popping the item restores it.
 *   2. `useEditingStore.exitEditing` — pre-captures the state BEFORE the
 *      microtask cleanup atomic. The pre-state then overrides the global
 *      sidecar's POST-write snapshot (via `atomicWithPreSelectionSnapshot`)
 *      so undoing "exit editing + delete empty text" lands selection back
 *      on the restored node.
 *
 * Editing-mode `nodeId` is NOT captured here — it is the doc's local
 * editing session, which rides the same history entry as a local effect
 * and reaches Zustand through the editing bridge. PM cursor / selection range are NOT captured here either —
 * `yUndoBridge` stamps PM's `RelativePosition` onto a separate stack-item
 * meta key so PM's reverse-sync can restore the cursor naturally.
 */
export function captureSelectionSnapshot(
  sel: ReturnType<
    typeof useSelectionStore.getState
  > = useSelectionStore.getState(),
): SelectionSnapshot {
  return {
    ...captureSceneSelection(sel.selection),
    hoveredTarget: sel.hoveredTarget,
    editingPathId: sel.editingPathId,
  };
}
