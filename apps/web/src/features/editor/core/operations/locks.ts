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

import type { NodeLockInput } from '@repo/engine/operations';
import type { OperationResult } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { useFrameLockStore } from '@/features/editor/core/stores/frameLock';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { getNodeWorldBounds, overlapsFrame } from '@repo/engine/geometry';
import { DROP_OVERLAP_THRESHOLD } from '@repo/renderer/config';

export { useFrameLockStore };

// ─── Escape Lock ──────────────────────────────────────────────────────────────

/**
 * Internal logic for setEscapeLock — pure work, no atomic boundary.
 * Use `setEscapeLock` (without underscore) from external callers.
 */
async function _setEscapeLock(input: NodeLockInput): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    const itemBounds = getNodeWorldBounds(graph, input.nodeId);
    const frameBounds = getNodeWorldBounds(graph, input.parentId);

    if (overlapsFrame(itemBounds, frameBounds, DROP_OVERLAP_THRESHOLD)) {
      useFrameLockStore.getState().setLock(input.nodeId, input.parentId, 'escape');
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'lock-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Sets an escape lock — only if the node currently overlaps the frame
 * (otherwise there's nothing for canvas drag to re-absorb it into).
 *
 * Call after reparenting a node away from a frame via the layers panel.
 */
export async function setEscapeLock(input: NodeLockInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return doc.atomic('Set escape lock', () => _setEscapeLock(input));
}

// ─── Enter Lock ───────────────────────────────────────────────────────────────

/**
 * Internal logic for setEnterLock — pure work, no atomic boundary.
 * Use `setEnterLock` (without underscore) from external callers.
 */
async function _setEnterLock(input: NodeLockInput): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    const itemBounds = getNodeWorldBounds(graph, input.nodeId);
    const frameBounds = getNodeWorldBounds(graph, input.parentId);

    if (!overlapsFrame(itemBounds, frameBounds, DROP_OVERLAP_THRESHOLD)) {
      useFrameLockStore.getState().setLock(input.nodeId, input.parentId, 'enter');
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'lock-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Sets an enter lock — only if the node does NOT yet overlap the frame
 * (if it already overlaps, canvas drag won't pull it out anyway).
 *
 * Call after reparenting a node into a frame via the layers panel.
 */
export async function setEnterLock(input: NodeLockInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return doc.atomic('Set enter lock', () => _setEnterLock(input));
}

// ─── Release (shared) ─────────────────────────────────────────────────────────

/**
 * Releases any active lock for nodeId based on its kind:
 *   escape → clears when node no longer overlaps the locked frame
 *   enter  → clears when node now overlaps the locked frame
 *
 * Call on every canvas pointer-up.
 */
export function tryReleaseFrameLock(nodeId: string): void {
  const lockStore = useFrameLockStore.getState();
  const lock = lockStore.locks.get(nodeId);
  if (!lock) return;

  const graph = requireGraph();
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

/**
 * Internal logic for clearLocks — pure work, no atomic boundary.
 * Use `clearLocks` (without underscore) from external callers.
 */
async function _clearLocks(input: { nodeId: NodeId }): Promise<OperationResult> {
  try {
    useFrameLockStore.getState().clearLock(input.nodeId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'lock-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/** Clears any lock for nodeId — call when the node is removed from the scene. */
export async function clearLocks(input: { nodeId: NodeId }): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return doc.atomic('Clear locks', () => _clearLocks(input));
}
