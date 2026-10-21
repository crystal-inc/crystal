import { useSceneStore } from '../stores/scene';
import { canMainAdoptEditingSession } from './currentMainCanvasSession';
import type { WorkspaceDoc } from '@repo/workspace';
import { useEditingStore } from '@/features/editor/core/stores/editing';

/**
 * One-way bridge from the doc's local editing session → the
 * `useEditingStore.nodeId`. Fires whenever the session changes; the store's
 * `_setNodeIdFromYjs` short-circuits when the value already matches, so
 * our own sync-flips that happen BEFORE the atomic write (from
 * `enterEditing` / `exitEditing`) reflect back as no-ops.
 *
 * Where the bridge earns its keep:
 *   - Undo / redo. The history entry's local effect restores the session,
 *     the subscription fires here, and Zustand catches up — without any
 *     direct call to `enterEditing` (which would re-enter the
 *     atomic-wrapping path and create another stack item, looping forever).
 *
 * The session is per-view local state and is never written into the
 * document; remote editing indicators belong to presence, not here.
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
