import { getNodeRotatedVisualBounds, type Bounds } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { GesturePresence } from '../../core/PresenceProvider';

/** Names the nodes near a rect — `SpatialIndex.search`'s shape, as a value. */
export type UnindexedNodeSearch = (rect: Bounds) => readonly string[];

/**
 * The ids a gesture or layout preview has moved: overrides and descendants,
 * because a container carries its subtree — a child of a dragged frame has no
 * override of its own and still moves the full distance its parent does.
 */
function movedNodeIds(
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
 * A stand-in index for the nodes the real one is WRONG about, searched the same
 * way: give it a rect, it names the moved nodes near it.
 *
 * The renderer's `SpatialIndex` is built from committed bounds and is not
 * rebuilt mid-gesture, so an element a gesture has moved is still filed where it
 * started. A hit test that pre-filters candidates through that index therefore
 * never even OFFERS the moved element at the place it is drawn, and no amount of
 * exact measurement downstream can recover it — the element is simply not in the
 * list. This is what puts it back.
 *
 * The rect filter is the point, not a refinement of it. Handing the whole moved
 * subtree over as candidates is correct but not affordable: dragging a frame of
 * 400 children would put 400 contour solves on every pointer move, and 399 of
 * them are nowhere near the pointer. Their live AABB answers that far more
 * cheaply — the same bargain the spatial index strikes for the rest of the
 * scene, which is why the moved nodes need their own version of it rather than
 * an exemption from it.
 *
 * It is a LINEAR SCAN of the moved subtree, not a tree, and it is rebuilt on
 * every pointer move because presence is. Measured (`hitTestGrab` end to end,
 * median of five 600–3000-iteration runs under tsx/node, on scenes of turned
 * rects) that is: no change at all with nothing in flight (~22 µs either way),
 * ~22 → ~29 µs dragging one element of 400, ~24 → ~38 µs dragging ten, and
 * ~54 → ~291 µs for the outlier this bound exists for — a container carrying
 * 400 children, where the unfiltered version cost ~800 µs.
 *
 * That outlier is the one place pointing during a gesture costs more than it
 * used to. If it ever has to come down, the sharper answer is not a second
 * R-tree but the observation that a node WITHOUT an override of its own is
 * carried RIGIDLY by its nearest overridden ancestor: the committed index can
 * then be asked the search rect mapped BACK through that one matrix, which costs
 * one query per overridden node instead of one AABB per moved node.
 *
 * LocalScene component overrides use the same search; committed graph topology
 * excludes preview ghosts. `undefined` when neither source has changed nodes.
 */
export function liveGestureCandidates(
  graph: SceneGraphLike,
  presence: GesturePresence | null,
  localOverrides?: Iterable<string>,
): UnindexedNodeSearch | undefined {
  if (!presence?.overrides.size && localOverrides === undefined)
    return undefined;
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
