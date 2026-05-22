import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import type { SelectionSnapshot } from '@/features/editor/core/workspace/selectionSnapshot';

/**
 * Read current selection + editing state into a snapshot. Used by:
 *   1. `useUndoSelectionSidecar` — to stamp each new undo-stack item with
 *      the selection state at write time, so popping the item restores it.
 *   2. `useEditingStore.enterEditing` / `exitEditing` — to pre-capture the
 *      state BEFORE flipping editing on/off, so the resulting atomic's
 *      stack-item meta can be overridden to that pre-state. Undoing the
 *      atomic then rewinds selection / editing to the pre-write moment
 *      (Figma-style: cmd+z after "Enter editing" leaves editing, cmd+z
 *      after "Delete empty text" restores the node AND re-enters editing).
 */
export function captureSelectionSnapshot(): SelectionSnapshot {
  const sel = useSelectionStore.getState();
  const edit = useEditingStore.getState();
  return {
    selectedIds: [...sel.selectedIds],
    hoveredId: sel.hoveredId,
    editingPathId: sel.editingPathId,
    editing: edit.nodeId
      ? {
          nodeId: edit.nodeId,
          cursorPos: edit.cursorPos,
          selectionStart: edit.selectionStart,
          selectionEnd: edit.selectionEnd,
        }
      : null,
  };
}
