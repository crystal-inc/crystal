import {
  getNodeRotatedVisualBounds,
  type Bounds,
  type SpatialIndex,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { GesturePresence } from '../../core/PresenceProvider';

/** Names the nodes near a rect: `SpatialIndex.search`'s shape, as a value. */
export type UnindexedNodeSearch = (rect: Bounds) => readonly string[];

/** The committed index and its exact graph owner; never the drawn projection. */
export interface CommittedCandidateIndex {
  readonly graph: SceneGraphLike;
  readonly index: SpatialIndex;
}

/**
 * The ids a gesture or layout preview has moved: overrides and descendants,
 * because a container carries its subtree; a child of a dragged frame has no
 * override of its own and still moves the full distance its parent does.
 */
export function movedNodeIds(
  graph: SceneGraphLike,
  overriddenIds: Iterable<string>,
): ReadonlySet<string> {
  const ids = new Set<string>();
  const pending = [...overriddenIds];
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (ids.has(id) || graph.getNode(id) === undefined) continue;
    ids.add(id);
    pending.push(...graph.getChildIds(id));
  }
  return ids;
}

/**
 * Search the nodes whose drawn bounds differ from the committed index.
 *
 * A rigid group move can use that same R-tree by mapping the query backwards
 * through its translation. The producer supplies a conservative error bound
 * for per-node rounding; exact live hit testing still decides the winner.
 * Non-rigid previews keep the general linear candidate search.
 */
export function liveGestureCandidates(
  graph: SceneGraphLike,
  presence: GesturePresence | null,
  localOverrides?: Iterable<string>,
  committed?: CommittedCandidateIndex,
): UnindexedNodeSearch | undefined {
  if (!presence?.overrides.size && localOverrides === undefined)
    return undefined;
  const rigid = presence?.rigidTranslation;
  if (
    rigid &&
    committed &&
    localOverrides === undefined &&
    rigid.sourceGraph === committed.graph &&
    rigid.sourceVersion === committed.graph.getVersion()
  ) {
    return (rect) =>
      committed.index
        .search({
          x: rect.x - rigid.dx - rigid.errorX,
          y: rect.y - rigid.dy - rigid.errorY,
          width: rect.width + 2 * rigid.errorX,
          height: rect.height + 2 * rigid.errorY,
        })
        .filter((id) => rigid.nodeIds.has(id));
  }
  const ids = movedNodeIds(graph, [
    ...(presence?.overrides.keys() ?? []),
    ...(localOverrides ?? []),
  ]);
  if (ids.size === 0) return undefined;
  return (rect) => {
    const maxX = rect.x + rect.width;
    const maxY = rect.y + rect.height;
    const near: string[] = [];
    for (const id of ids) {
      const bounds = getNodeRotatedVisualBounds(graph, id);
      if (
        bounds.x <= maxX &&
        bounds.x + bounds.width >= rect.x &&
        bounds.y <= maxY &&
        bounds.y + bounds.height >= rect.y
      ) {
        near.push(id);
      }
    }
    return near;
  };
}
