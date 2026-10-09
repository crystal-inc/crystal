/**
 * Editor Locks
 *
 * Centralises all interaction-blocking logic for the editor.
 * One generic store (useFrameLockStore) handles both lock directions:
 *
 * --- Escape Lock (kind='escape') ---
 * Node dragged OUT of a frame via layers panel → canvas drag must not re-absorb it.
 *   Set:     setEscapeLock({ nodeId, parentId }) — if node still overlaps frame
 *   Check:   findDropTargetContainer skips frames where isBlocked() is true
 *   Release: tryReleaseFrameLock(nodeId) on pointer-up — clears when node no longer overlaps
 *
 * --- Enter Lock (kind='enter') ---
 * Node dragged INTO a frame via layers panel → canvas drag must not pull it back out.
 *   Set:     setEnterLock({ nodeId, parentId }) — if node does not yet overlap frame
 *   Check:   NodeDragInteraction skips moveNode when isEnterLocked() is true
 *   Release: tryReleaseFrameLock(nodeId) on pointer-up — clears when node now overlaps
 *
 * Adding new locks: extend LockKind in store/frameLock.ts, add check sites as needed.
 */

import type {
  NodeLockInput,
  OperationResult,
} from '@repo/workspace/operations';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { NodeId } from '@repo/engine/nodes';
import { useFrameLockStore } from '@/features/editor/core/stores/frameLock';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getNodeWorldBounds, overlapsFrame } from '@repo/engine/geometry';
import { DROP_OVERLAP_THRESHOLD } from '@repo/renderer/config';

export { useFrameLockStore };

// ─── Escape Lock ──────────────────────────────────────────────────────────────

/**
 * Sets an escape lock — only if the node currently overlaps the frame
 * (otherwise there's nothing for canvas drag to re-absorb it into).
 *
 * Frame locks are per-user SESSION state (`useFrameLockStore`), not document
 * state — like selection/hover, they never enter `WorkspaceDoc`, so they do
 * NOT open a labeled workspace action (that also lets them run inside another
 * action, e.g. as a side effect of a layer-panel reparent, without the runner
 * rejecting a nested action). Signature stays `Promise<OperationResult>` for
 * the `WorkspaceActions` contract.
 *
 * Call after reparenting a node away from a frame via the layers panel.
 */
export async function setEscapeLock(
  input: NodeLockInput,
  scene?: SceneGraphLike,
  store: ReturnType<
    typeof useFrameLockStore.getState
  > = useFrameLockStore.getState(),
): Promise<OperationResult> {
  try {
    const graph = scene ?? requireGraph();
    const itemBounds = getNodeWorldBounds(graph, input.nodeId);
    const frameBounds = getNodeWorldBounds(graph, input.parentId);

    if (overlapsFrame(itemBounds, frameBounds, DROP_OVERLAP_THRESHOLD)) {
      store.setLock(input.nodeId, input.parentId, 'escape');
    }
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'lock-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

// ─── Enter Lock ───────────────────────────────────────────────────────────────

/**
 * Sets an enter lock — only if the node does NOT yet overlap the frame
 * (if it already overlaps, canvas drag won't pull it out anyway). Session
 * state, not a document action (see `setEscapeLock`).
 *
 * Call after reparenting a node into a frame via the layers panel.
 */
export async function setEnterLock(
  input: NodeLockInput,
  scene?: SceneGraphLike,
  store: ReturnType<
    typeof useFrameLockStore.getState
  > = useFrameLockStore.getState(),
): Promise<OperationResult> {
  try {
    const graph = scene ?? requireGraph();
    const itemBounds = getNodeWorldBounds(graph, input.nodeId);
    const frameBounds = getNodeWorldBounds(graph, input.parentId);

    if (!overlapsFrame(itemBounds, frameBounds, DROP_OVERLAP_THRESHOLD)) {
      store.setLock(input.nodeId, input.parentId, 'enter');
    }
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'lock-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

// ─── Release (shared) ─────────────────────────────────────────────────────────

/**
 * Releases any active lock for nodeId based on its kind:
 *   escape → clears when node no longer overlaps the locked frame
 *   enter  → clears when node now overlaps the locked frame
 *
 * Call on every canvas pointer-up.
 */
export function tryReleaseFrameLock(
  nodeId: string,
  lockStore: ReturnType<
    typeof useFrameLockStore.getState
  > = useFrameLockStore.getState(),
  scene?: SceneGraphLike,
): void {
  const lock = lockStore.locks.get(nodeId);
  if (!lock) return;

  const graph = scene ?? requireGraph();
  if (!graph.getNode(lock.frameId) || !graph.getNode(nodeId)) {
    lockStore.clearLock(nodeId);
    return;
  }

  const overlaps = overlapsFrame(
    getNodeWorldBounds(graph, nodeId),
    getNodeWorldBounds(graph, lock.frameId),
    DROP_OVERLAP_THRESHOLD,
  );

  const shouldRelease = lock.kind === 'escape' ? !overlaps : overlaps;
  if (shouldRelease) lockStore.clearLock(nodeId);
}

// ─── Cleanup ──────────────────────────────────────────────────────────────────

/** Clears any lock for nodeId — call when the node is removed from the scene.
 *  Session state, not a document action (see `setEscapeLock`). */
export async function clearLocks(input: {
  nodeId: NodeId;
}): Promise<OperationResult> {
  try {
    useFrameLockStore.getState().clearLock(input.nodeId);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'lock-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}
