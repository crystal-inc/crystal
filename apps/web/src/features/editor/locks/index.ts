/**
 * Editor Locks
 *
 * Centralises all interaction-blocking logic for the editor. Currently the only
 * lock is the "escape lock" — a mechanism that prevents a node from being
 * re-absorbed into a frame it was intentionally dragged out of via the layers panel.
 *
 * How the escape lock works:
 *   1. When a node leaves a frame through the layers panel, trySetEscapeLock() is called.
 *      If the node still overlaps the frame geometrically (≥ DROP_OVERLAP_THRESHOLD),
 *      a lock is recorded: "node X must not become a child of frame Y".
 *      If the node is already outside the frame's bounds, no lock is needed.
 *
 *   2. InteractionHandler.findDropTargetFrame() skips any frame that is locked for the
 *      dragged node, so canvas drag cannot pull the node back in.
 *      The node itself is free to move — only re-parenting into that frame is blocked.
 *
 *   3. On every canvas pointer-up, tryReleaseEscapeLock() is called. Once the node's
 *      overlap with the locked frame falls below the threshold the lock is cleared and
 *      the frame can absorb the node again via normal canvas drag behaviour.
 *
 * Adding new locks:
 *   Follow the same pattern — keep the Zustand state in store/, put the logic here.
 */

import { useEscapeLockStore } from '@/store/escapeLock';
import { useSceneStore } from '@/store/scene';
import { getIntersectionArea, getNodeWorldBounds } from '@/utils/bounds';
import { DROP_OVERLAP_THRESHOLD } from '@/constants/canvas';

export { useEscapeLockStore };

/**
 * Sets an escape lock for sourceId on frameId — but only if the node currently overlaps
 * the frame enough that the lock is actually needed. If the node is already outside the
 * frame's bounds the lock is skipped (nothing to guard against).
 *
 * Call this after a node is reparented away from a frame via the layers panel,
 * after any position corrections have been applied.
 */
export function trySetEscapeLock(sourceId: string, frameId: string): void {
  const nodes = useSceneStore.getState().nodes;
  const itemBounds = getNodeWorldBounds(nodes, sourceId);
  const frameBounds = getNodeWorldBounds(nodes, frameId);
  const overlapArea = getIntersectionArea(itemBounds, frameBounds);
  const itemArea = itemBounds.width * itemBounds.height;

  if (itemArea > 0 && overlapArea / itemArea >= DROP_OVERLAP_THRESHOLD) {
    useEscapeLockStore.getState().setLock(sourceId, frameId);
  }
}

/**
 * Clears the escape lock for nodeId if the node has moved far enough outside the locked
 * frame (overlap drops below DROP_OVERLAP_THRESHOLD). No-op if the node has no active lock.
 *
 * Call this on every canvas pointer-up so the lock is released as soon as the user
 * has genuinely moved the node away from the frame.
 */
export function tryReleaseEscapeLock(nodeId: string): void {
  const lockStore = useEscapeLockStore.getState();
  const frameId = lockStore.locks.get(nodeId);
  if (!frameId) return;

  const nodes = useSceneStore.getState().nodes;
  const itemBounds = getNodeWorldBounds(nodes, nodeId);
  const frameBounds = getNodeWorldBounds(nodes, frameId);
  const overlapArea = getIntersectionArea(itemBounds, frameBounds);
  const itemArea = itemBounds.width * itemBounds.height;
  const isStillInside = itemArea > 0 && overlapArea / itemArea >= DROP_OVERLAP_THRESHOLD;

  if (!isStillInside) lockStore.clearLock(nodeId);
}
