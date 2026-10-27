/**
 * Session locks preserve explicit Layers reparenting until the canvas cursor
 * crosses the locked frame's body: outside releases escape, inside releases
 * enter. Node overlap never controls their lifecycle.
 */

import type {
  NodeLockInput,
  OperationResult,
} from '@repo/workspace/operations';
import { nodeClipContainsPoint, type SceneGraphLike } from '@repo/engine/scene';
import type { NodeId } from '@repo/engine/nodes';
import { useFrameLockStore } from '@/features/editor/core/stores/frameLock';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { nodeWorldAffine, type Point } from '@repo/engine/geometry';

export { useFrameLockStore };

// ─── Escape Lock ──────────────────────────────────────────────────────────────

/**
 * Sets an escape lock after explicit Layers reparenting. The next canvas
 * cursor sample decides whether the lock is still needed.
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
    if (graph.getNode(input.nodeId) && graph.getNode(input.parentId)) {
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
 * Sets an enter lock after explicit Layers reparenting. Session state,
 * not a document action (see `setEscapeLock`).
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
    if (graph.getNode(input.nodeId) && graph.getNode(input.parentId)) {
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
 * Releases locks when the actual canvas cursor crosses the frame body.
 * Calls without a pointer only clean up missing nodes; terminal cleanup must
 * never substitute node overlap for the cursor.
 */
export function tryReleaseFrameLocks(
  nodeIds: readonly string[],
  lockStore: ReturnType<
    typeof useFrameLockStore.getState
  > = useFrameLockStore.getState(),
  scene?: SceneGraphLike,
  pointerWorld?: Point,
): void {
  if (lockStore.locks.size === 0) return;
  const releaseIds: string[] = [];
  // Call-local memoization: every lock in this sample shares one pointer and
  // graph snapshot, so each shared frame body needs at most one affine hit test.
  const frameSides = new Map<
    string,
    'missing' | 'inside' | 'outside' | 'unchecked'
  >();
  let graph = scene;
  for (const nodeId of nodeIds) {
    const lock = lockStore.locks.get(nodeId);
    if (!lock) continue;
    graph ??= requireGraph();
    if (!graph.getNode(nodeId)) {
      releaseIds.push(nodeId);
      continue;
    }

    let side = frameSides.get(lock.frameId);
    if (side === undefined) {
      const frame = graph.getNode(lock.frameId);
      if (!frame) {
        side = 'missing';
      } else if (!pointerWorld) {
        side = 'unchecked';
      } else {
        side = nodeClipContainsPoint(
          frame,
          nodeWorldAffine(graph, frame.id),
          pointerWorld,
        )
          ? 'inside'
          : 'outside';
      }
      frameSides.set(lock.frameId, side);
    }
    if (
      side === 'missing' ||
      (lock.kind === 'escape' && side === 'outside') ||
      (lock.kind === 'enter' && side === 'inside')
    ) {
      releaseIds.push(nodeId);
    }
  }
  lockStore.clearLocks(releaseIds);
}

/** Single-node compatibility entry point; shares the batch release policy. */
export function tryReleaseFrameLock(
  nodeId: string,
  lockStore: ReturnType<
    typeof useFrameLockStore.getState
  > = useFrameLockStore.getState(),
  scene?: SceneGraphLike,
  pointerWorld?: Point,
): void {
  tryReleaseFrameLocks([nodeId], lockStore, scene, pointerWorld);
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
