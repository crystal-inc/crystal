import {
  getWorkspaceEditAuthority,
  isWorkspaceEditable,
} from './workspaceEditAuthority';
/**
 * Reactive bindings for the WorkspaceDoc's undo manager.
 *
 *  - `useUndo(doc)` returns `{ undo, redo, canUndo, canRedo, undoLabel, redoLabel }`
 *    via `useSyncExternalStore`, re-rendering when the undo/redo stacks
 *    change.
 *  - `useUndoSelectionSidecar(doc)` attaches selection snapshotting onto the
 *    undo stack items so Cmd+Z also restores the canvas selection that
 *    was active when the change was captured. Mount ONCE at the editor
 *    root.
 *
 * Selection sidecar pattern:
 *   - On `stack-item-added` (either stack), snapshot current canvas
 *     selection into `stackItem.meta`. Yjs fires this for BOTH the
 *     original write AND when an item is pushed onto the opposite stack
 *     during undo/redo — so by snapshotting every time we also capture
 *     the "post-undo" selection.
 *   - On `stack-item-popped`, restore the selection from the popped
 *     item's meta. The snapshot on the popped item was taken at the
 *     write boundary — which is the state we want to restore to.
 *   - Workaround for yjs#611: re-snapshot on every add so the post-undo
 *     + new-write path retains meta (otherwise the fresh undo-stack
 *     entry would have empty meta).
 *
 * What is NOT in the sidecar (and why):
 *   - `editing.nodeId` — rides yjs undo directly via `yEditingSessions`;
 *     the `editingSessionsBridge` fans Y.Map changes into Zustand.
 *   - PM cursor / selection range — y-prosemirror's reverse-sync owns
 *     it, and `yUndoBridge` stamps PM's relative position onto a
 *     separate stack-item meta key for accurate restore.
 *   - Viewport, activeTool, frameLock, theme — session-local, not
 *     history-worthy.
 */

import { useSyncExternalStore, useMemo, useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceDoc, UndoEvent } from '@repo/workspace';
import { useSelectionStore } from '../stores/selection';
import {
  SELECTION_KEY,
  SKIP_GLOBAL_SELECTION_KEY,
  type SelectionSnapshot,
} from './selectionSnapshot';
import { captureSelectionSnapshot } from './captureSelection';
import { isAgentOrigin } from './agentOrigins';

interface UndoSnapshot {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
}

/**
 * Restore canvas selection state from a snapshot. Three slots:
 *   - `useSelectionStore` (scene targets, hover target, editingPathId).
 *
 * Intentionally NOT restored here:
 *   - `editing.nodeId` — lives in `yEditingSessions` and rides yjs undo
 *     directly; the editing bridge fans the Y.Map change into Zustand.
 *   - PM cursor / selection range — y-prosemirror's reverse-sync handles
 *     it naturally, and `yUndoBridge` stamps PM's relative position onto
 *     a separate stack-item meta key for accurate restore.
 */
function restoreSelection(snapshot: SelectionSnapshot): void {
  // History restores UI context for a reverted workspace state. It is not a
  // new user choice of a text-property source, so sampling here would rewind
  // the sticky snapshot that was deliberately captured before leaving edit.
  useSelectionStore.getState().restoreSelection(snapshot);
  useSelectionStore.getState().setHovered(snapshot.hoveredTarget);
  useSelectionStore.getState().setEditingPathId(snapshot.editingPathId);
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
      const offAuthority = getWorkspaceEditAuthority(doc)?.subscribe(cb);
      const offAdded = undoManager.on('stack-item-added', cb);
      const offPopped = undoManager.on('stack-item-popped', cb);
      return () => {
        offAuthority?.();
        offAdded();
        offPopped();
      };
    },
    [undoManager, doc],
  );

  const getSnapshot = useMemo(
    () => () => {
      const next: UndoSnapshot = {
        canUndo: isWorkspaceEditable(doc) && undoManager.canUndo(),
        canRedo: isWorkspaceEditable(doc) && undoManager.canRedo(),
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
    [undoManager, doc],
  );

  const snap = useSyncExternalStore(subscribe, getSnapshot);

  return {
    undo: () => {
      if (isWorkspaceEditable(doc)) undoManager.undo();
    },
    redo: () => {
      if (isWorkspaceEditable(doc)) undoManager.redo();
    },
    canUndo: snap.canUndo,
    canRedo: snap.canRedo,
    undoLabel: snap.undoLabel,
    redoLabel: snap.redoLabel,
  };
}

/** The selection as it stood before the agent update now being applied. */
let preApplySelection: SelectionSnapshot | null = null;

/**
 * Called by the realtime client right before it applies an agent-authored update. The undo
 * entry that apply creates restores THIS selection — the one the user had before the agent
 * wrote — rather than whatever the write left behind (a removed node already pruned from it).
 */
export function rememberPreApplySelection(): void {
  preApplySelection = captureSelectionSnapshot();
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
      // Per-call atomics (`atomicWithPreSelectionSnapshot`) may have
      // already stamped a PRE-write snapshot for this item — they signal
      // that via the skip flag. Honour the opt-out so the global default
      // never clobbers a caller-curated snapshot.
      if (event.stackItem.meta.get(SKIP_GLOBAL_SELECTION_KEY) === true) return;
      if (isAgentOrigin(event.origin) && preApplySelection !== null) {
        event.stackItem.meta.set(SELECTION_KEY, preApplySelection);
        preApplySelection = null;
        return;
      }
      // Snapshot the current selection so it's restored when this stack
      // item is later popped. Re-snapshotting on every add works around
      // yjs#611 — when Yjs auto-creates a redo-stack item during undo,
      // the new item starts with empty meta; snapshotting here stamps it.
      event.stackItem.meta.set(SELECTION_KEY, captureSelectionSnapshot());
    };

    const onPopped = (event: UndoEvent) => {
      const snap = event.stackItem.meta.get(SELECTION_KEY) as
        | SelectionSnapshot
        | undefined;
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
