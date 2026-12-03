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
 *    undo stack items so Cmd+Z restores the invoking canvas selection.
 *    Mounted views borrow one subscription per canonical document.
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
 *   - `editing.nodeId` — the doc's local editing session rides history as
 *     a local effect; the `editingSessionsBridge` fans it into Zustand.
 *   - PM cursor / selection range — y-prosemirror's reverse-sync owns
 *     it, and `yUndoBridge` stamps PM's relative position onto a
 *     separate stack-item meta key for accurate restore.
 *   - Viewport, activeTool, frameLock, theme — session-local, not
 *     history-worthy.
 */

import type { CanvasStateBinding } from '../engine/canvasStateBinding';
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
 *   - `editing.nodeId` — the doc's local editing session rides history as a
 *     local effect; the editing bridge fans the change into Zustand.
 *   - PM cursor / selection range — y-prosemirror's reverse-sync handles
 *     it naturally, and `yUndoBridge` stamps PM's relative position onto
 *     a separate stack-item meta key for accurate restore.
 */
function restoreSelection(
  snapshot: SelectionSnapshot,
  selection = useSelectionStore.getState(),
): void {
  // History restores UI context for a reverted workspace state. It is not a
  // new user choice of a text-property source, so sampling here would rewind
  // the sticky snapshot that was deliberately captured before leaving edit.
  selection.restoreSelection(snapshot);
  selection.setHovered(snapshot.hoveredTarget);
  selection.setEditingPathId(snapshot.editingPathId);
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

// Canonical history ownership is document-keyed; view registrations borrow its
// single selection-sidecar subscription. These are live owners, not a cache.
interface SelectionOwner {
  binding?: CanvasStateBinding;
  acceptsCommands(): boolean;
}
interface SelectionSidecar {
  owners: Set<SelectionOwner>;
  dispose(): void;
}
const sidecars = new WeakMap<WorkspaceDoc, SelectionSidecar>();
interface HistoryOwner {
  readonly binding: CanvasStateBinding;
  consumed: boolean;
}
const historyOwners = new WeakMap<WorkspaceDoc, HistoryOwner[]>();

function currentHistoryOwner(doc: WorkspaceDoc): HistoryOwner | undefined {
  const action = doc.undo.activeHistoryAction;
  if (action !== 'undo' && action !== 'redo') return;
  return historyOwners.get(doc)?.find((owner) => !owner.consumed);
}
/** Per document, the selection before each agent step's first write, by its origin. */
const preApplySelections = new WeakMap<
  WorkspaceDoc,
  Map<unknown, SelectionSnapshot>
>();
let legacyPreApplySelection: SelectionSnapshot | null = null;

function selectionOwner(doc: WorkspaceDoc): SelectionOwner | undefined {
  const owners = sidecars.get(doc)?.owners;
  const history = currentHistoryOwner(doc)?.binding;
  for (const owner of owners ?? []) {
    if (owner.binding && !owner.binding.isCurrent()) continue;
    if (history ? owner.binding === history : owner.acceptsCommands())
      return owner;
  }
}

/** Pin restore/capture to the invoking view through asynchronous settlement. */
export async function withCanvasHistoryOwner(
  binding: CanvasStateBinding,
  action: () => Promise<void>,
): Promise<void> {
  // Calls immediately enqueue in WorkspaceDoc's FIFO history queue. Distinct
  // leases prevent one completed PM request from clearing another pending one.
  const owners = historyOwners.get(binding.document) ?? [];
  const owner = { binding, consumed: false };
  owners.push(owner);
  historyOwners.set(binding.document, owners);
  try {
    await action();
  } finally {
    owners.splice(owners.indexOf(owner), 1);
    if (owners.length === 0) historyOwners.delete(binding.document);
  }
}

/**
 * Capture the receiving document's view before an agent update can prune it, for the step
 * written under `origin` (one per agent turn, so concurrent turns keep their own).
 */
export function rememberPreApplySelection(
  doc?: WorkspaceDoc,
  origin?: unknown,
): void {
  if (!doc) {
    legacyPreApplySelection = captureSelectionSnapshot();
    return;
  }
  const owner = selectionOwner(doc);
  if (!owner) return;
  let byOrigin = preApplySelections.get(doc);
  if (!byOrigin) preApplySelections.set(doc, (byOrigin = new Map()));
  byOrigin.set(
    origin,
    captureSelectionSnapshot(owner.binding?.state.selection.getState()),
  );
}

/**
 * The step written under `origin` will not be added (it joined an earlier step, or was
 * discarded): drop the selection remembered for it.
 */
export function forgetPreApplySelection(doc: WorkspaceDoc, origin: unknown): void {
  const byOrigin = preApplySelections.get(doc);
  if (!byOrigin?.delete(origin) || byOrigin.size > 0) return;
  preApplySelections.delete(doc);
}

function createSelectionSidecar(doc: WorkspaceDoc): SelectionSidecar {
  const owners = new Set<SelectionOwner>();
  const onAdded = (event: UndoEvent) => {
    const owner = selectionOwner(doc);
    if (!owner || event.stackItem.meta.get(SKIP_GLOBAL_SELECTION_KEY) === true)
      return;
    const byOrigin = preApplySelections.get(doc);
    const preApply =
      byOrigin?.get(event.origin) ??
      byOrigin?.get(undefined) ??
      legacyPreApplySelection;
    if (isAgentOrigin(event.origin) && preApply) {
      event.stackItem.meta.set(SELECTION_KEY, preApply);
      if (byOrigin?.has(event.origin)) byOrigin.delete(event.origin);
      else byOrigin?.delete(undefined);
      legacyPreApplySelection = null;
    } else {
      // Capture on both stacks, including the counterpart Yjs creates during
      // Undo/Redo. Explicit pre-write metadata remains authoritative above.
      event.stackItem.meta.set(
        SELECTION_KEY,
        captureSelectionSnapshot(owner.binding?.state.selection.getState()),
      );
    }
  };
  const onPopped = (event: UndoEvent) => {
    const owner = selectionOwner(doc);
    const snapshot = event.stackItem.meta.get(SELECTION_KEY) as
      | SelectionSnapshot
      | undefined;
    if (owner && snapshot)
      restoreSelection(snapshot, owner.binding?.state.selection.getState());
    const history = currentHistoryOwner(doc);
    if (history) history.consumed = true;
  };
  const offAdded = doc.undo.on('stack-item-added', onAdded);
  const offPopped = doc.undo.on('stack-item-popped', onPopped);
  return {
    owners,
    dispose() {
      offAdded();
      offPopped();
      preApplySelections.delete(doc);
    },
  };
}

/** Each mounted view borrows one document-owned capture/restore subscription. */
export function useUndoSelectionSidecar(
  doc: WorkspaceDoc,
  binding?: CanvasStateBinding,
  acceptsCommands: () => boolean = () => true,
): void {
  useMountEffect(() => {
    const sidecar = sidecars.get(doc) ?? createSelectionSidecar(doc);
    sidecars.set(doc, sidecar);
    const owner = { binding, acceptsCommands };
    sidecar.owners.add(owner);
    return () => {
      sidecar.owners.delete(owner);
      if (sidecar.owners.size === 0) {
        sidecars.delete(doc);
        sidecar.dispose();
      }
    };
  });
}
