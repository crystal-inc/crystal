import type { SceneGraphLike } from '@repo/engine/scene';
import { getLayerTreeOrder } from '../utils/getLayerTreeOrder';

/**
 * Compute per-id drop targets for an anchored multi-drag.
 *
 * The anchor (the grabbed row) is the user's intended landing point — items
 * before the anchor in DFS order get placed in front of it, items after get
 * placed behind, all under the same `targetParentId`. The chunk lands as a
 * contiguous run starting at `dropIndex`.
 *
 * DFS order (`getLayerTreeOrder`) is the source of truth — independent of
 * how the selection was assembled (click order, marquee, etc.). The caller
 * wraps the resulting `graph.moveNode` calls in a single `doc.labeledTransact`
 * so the whole reparent collapses to one undo step.
 *
 * Returns an empty map if `anchorId` is not in `ids` (the grabbed row must
 * be part of the selection for multi-drag semantics to apply).
 */
export function moveMultiSelection(
  graph: SceneGraphLike,
  ids: readonly string[],
  anchorId: string,
  targetParentId: string | null,
  dropIndex: number,
): Map<string, { parentId: string | null; index: number }> {
  const ordered = getLayerTreeOrder(graph, ids);
  const anchorPos = ordered.indexOf(anchorId);
  if (anchorPos < 0) return new Map();

  const before = ordered.slice(0, anchorPos);
  const after = ordered.slice(anchorPos + 1);
  const out = new Map<string, { parentId: string | null; index: number }>();
  let cursor = dropIndex;
  for (const id of [...before, anchorId, ...after]) {
    out.set(id, { parentId: targetParentId, index: cursor++ });
  }
  return out;
}
