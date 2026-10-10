import { useSceneStore } from '../stores/scene';
import { canMainAdoptEditingSession } from './currentMainCanvasSession';
import type { WorkspaceDoc } from '@repo/workspace';
import { useEditingStore } from '@/features/editor/core/stores/editing';

/**
 * One-way bridge from the doc's `yEditingSessions` Y.Map → the local
 * `useEditingStore.nodeId`. Fires whenever the Y.Map changes; the store's
 * `_setNodeIdFromYjs` short-circuits when the value already matches, so
 * our own sync-flips that happen BEFORE the atomic write (from
 * `enterEditing` / `exitEditing`) reflect back as no-ops.
 *
 * Where the bridge earns its keep:
 *   - Undo / redo. `Y.UndoManager` reverts the editing-session slot, the
 *     observer fires here, and Zustand catches up — without any direct
 *     call from the sidecar to `enterEditing` (which would re-enter the
 *     atomic-wrapping path and create another stack item, looping forever).
 *   - Future multiplayer: a remote client editing the same workspace will
 *     write its own slot. We ignore foreign slots today (only mirroring
 *     our own client's value), but the channel is already in the Y.Doc
 *     for awareness UI to consume later.
 *
 * Attached once per workspace bootstrap in `useBootstrapWorkspace`. Returns
 * the unsubscribe so dispose can tear it down.
 */
export function attachEditingSessionsBridge(doc: WorkspaceDoc): () => void {
  return doc.subscribeEditingSessions(() => {
    const id = doc.getLocalEditingNodeId();
    useEditingStore
      .getState()
      ._setNodeIdFromYjs(
        id &&
          canMainAdoptEditingSession(doc) &&
          useSceneStore.getState().graph?.getNodeLive(id)
          ? id
          : null,
      );
  });
}
