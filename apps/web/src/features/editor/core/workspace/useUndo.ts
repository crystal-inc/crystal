/**
 * Reactive bindings for the WorkspaceDoc's undo manager.
 *
 *  - `useUndo(doc)` returns `{ undo, redo, canUndo, canRedo, undoLabel, redoLabel }`
 *    via `useSyncExternalStore`, re-rendering when the undo/redo stacks
 *    change.
 *  - `useUndoSelectionSidecar(doc)` attaches selection snapshotting onto the
 *    undo stack items so Cmd+Z also restores the selection state that was
 *    active when the change was captured. Mount ONCE at the editor root.
 *
 * Selection sidecar pattern:
 *   - On `stack-item-added` (either stack), snapshot current selection into
 *     `stackItem.meta`. Yjs fires this for BOTH the original write AND when
 *     an item is pushed onto the opposite stack during undo/redo — so by
 *     snapshotting every time we also capture the "post-undo" selection.
 *   - On `stack-item-popped`, restore the selection from the popped item's
 *     meta. The snapshot on the popped item was taken at the write
 *     boundary — which is the state we want to restore to.
 *   - Workaround for yjs#611: re-snapshot on every add so the post-undo +
 *     new-write path retains meta (otherwise the fresh undo-stack entry
 *     would have empty meta).
 *
 * Exclusions: viewport, activeTool, frameLock, theme — all session-local,
 * not history-worthy. Only selection & editing state are considered part
 * of the undo-visible UX.
 */

import { useSyncExternalStore, useMemo, useRef } from 'react';
import { useMountEffect } from '@repo/shared/react/useMountEffect';
import type { WorkspaceDoc, UndoEvent } from '@repo/workspace';
import { useSelectionStore } from '../stores/selection';
import { useEditingStore } from '../stores/editing';

interface UndoSnapshot {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
}

interface SelectionSnapshot {
  selectedIds: string[];
  hoveredId: string | null;
  editingPathId: string | null;
  editing: {
    nodeId: string;
    cursorPos: number;
    selectionStart: number | null;
    selectionEnd: number | null;
  } | null;
}

const SELECTION_KEY = 'selectionSnapshot';

function captureSelection(): SelectionSnapshot {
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

function restoreSelection(snapshot: SelectionSnapshot): void {
  useSelectionStore.getState().setSelection(snapshot.selectedIds);
  useSelectionStore.getState().setHovered(snapshot.hoveredId);
  useSelectionStore.getState().setEditingPathId(snapshot.editingPathId);
  if (snapshot.editing) {
    useEditingStore.getState().enterEditing(snapshot.editing.nodeId);
    useEditingStore
      .getState()
      .updateCursor(
        snapshot.editing.cursorPos,
        snapshot.editing.selectionStart,
        snapshot.editing.selectionEnd,
      );
  } else {
    useEditingStore.getState().exitEditing();
  }
}

/**
 * Subscribe the component to the undo manager's stack state. Re-renders
 * whenever items are added/popped on either stack.
 */
export function useUndo(doc: WorkspaceDoc): {
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
} {
  const undoManager = doc.undo;

  // Stable snapshot identity — useSyncExternalStore requires the same
  // reference when nothing has changed, so memoize and compare structurally.
  const snapshotRef = useRef<UndoSnapshot | undefined>(undefined);

  const subscribe = useMemo(
    () => (cb: () => void) => {
      const offAdded = undoManager.on('stack-item-added', cb);
      const offPopped = undoManager.on('stack-item-popped', cb);
      return () => {
        offAdded();
        offPopped();
      };
    },
    [undoManager],
  );

  const getSnapshot = useMemo(
    () => () => {
      const next: UndoSnapshot = {
        canUndo: undoManager.canUndo(),
        canRedo: undoManager.canRedo(),
        undoLabel: undoManager.peekUndoLabel() ?? null,
        redoLabel: undoManager.peekRedoLabel() ?? null,
      };
      const prev = snapshotRef.current;
      if (
        prev &&
        prev.canUndo === next.canUndo &&
        prev.canRedo === next.canRedo &&
        prev.undoLabel === next.undoLabel &&
        prev.redoLabel === next.redoLabel
      ) {
        return prev;
      }
      snapshotRef.current = next;
      return next;
    },
    [undoManager],
  );

  const snap = useSyncExternalStore(subscribe, getSnapshot);

  return {
    undo: () => undoManager.undo(),
    redo: () => undoManager.redo(),
    canUndo: snap.canUndo,
    canRedo: snap.canRedo,
    undoLabel: snap.undoLabel,
    redoLabel: snap.redoLabel,
  };
}

/**
 * Attach selection-sidecar listeners. Call ONCE at the editor root.
 *
 * Writes selection state into stack items as they're created; restores it
 * when items are popped (undo or redo).
 */
export function useUndoSelectionSidecar(doc: WorkspaceDoc): void {
  const undoManager = doc.undo;
  useMountEffect(() => {
    const onAdded = (event: UndoEvent) => {
      // Snapshot the current selection so it's restored when this stack
      // item is later popped. Re-snapshotting on every add works around
      // yjs#611 — when Yjs auto-creates a redo-stack item during undo,
      // the new item starts with empty meta; snapshotting here stamps it.
      event.stackItem.meta.set(SELECTION_KEY, captureSelection());
    };

    const onPopped = (event: UndoEvent) => {
      const snap = event.stackItem.meta.get(SELECTION_KEY) as SelectionSnapshot | undefined;
      if (snap) restoreSelection(snap);
    };

    const offAdded = undoManager.on('stack-item-added', onAdded);
    const offPopped = undoManager.on('stack-item-popped', onPopped);
    return () => {
      offAdded();
      offPopped();
    };
  });
}
