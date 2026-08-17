import {
  getNodeRotatedVisualBounds,
  type Bounds,
  type WorldTransformCache,
} from '@repo/engine/geometry';
import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { GesturePresence } from '../../core/PresenceProvider';
import {
  createEffectiveTransformFrame,
  projectAuthoredEditNode,
  type EffectiveTransformFrame,
} from '../../core/effectiveTransform';

const EMPTY_IDS: ReadonlySet<string> = new Set<string>();

/**
 * Read-only SceneGraph projection of the LOCAL gesture in flight — the scene as
 * it is being DRAWN rather than as it was last committed.
 *
 * A gesture's in-flight values live in `PresenceProvider`, not in the graph, so
 * a question asked of the graph during a drag is answered about where the
 * element WAS. That is fine for anything that only needs the committed
 * document, and wrong for everything the user is looking at: while a drag is
 * running, "what is the pointer over?" and "what is outlined?" have to be the
 * same question, and the outline has always been drawn from presence.
 *
 * Rather than teaching each such consumer to merge presence itself — which is
 * how the two answers drifted apart in the first place — this projects the
 * merge ONCE, onto the graph surface every geometry helper already takes. A
 * caller hands the result to `hitTest`, `nodeWorldAffine`, `resolveSceneTarget`
 * or anything else that reads a `SceneGraphLike`, and gets the live answer with
 * no second statement of what "live" means.
 *
 * `projectAuthoredEditNode` is the one projection, shared with the hover
 * outline: the whole override lands on the node (a live corner-radius drag
 * changes how the shape is rounded, a live resize changes the size it is built
 * at) and the transform is decoded back to the node's PARENT-LOCAL box. Local
 * is what makes the composition work: `nodeWorldAffine` walks the same patched
 * ancestors, so a node carried by a dragged container is placed live without
 * carrying an override of its own, and the result equals
 * `resolveEffectiveWorldAffine` term for term.
 *
 * Topology is untouched — presence overrides components of nodes that already
 * exist, and never adds, removes or reparents one. (Preview hierarchy is
 * `LocalScene`'s business; compose `effectiveSceneGraph` underneath this when
 * both are wanted.)
 *
 * With NO gesture in flight the input graph is returned VERBATIM, so a consumer
 * that adopts this cannot change what it answers on an idle canvas — that
 * equivalence is structural rather than a thing to keep testing.
 */
export function presenceSceneGraph(
  graph: SceneGraphLike,
  worldTransformCache: WorldTransformCache,
  presence: GesturePresence | null,
  frame: EffectiveTransformFrame = createEffectiveTransformFrame(presence),
): SceneGraphLike {
  if (presence === null || presence.overrides.size === 0) return graph;

  // A node the gesture does not name is returned untouched, and the check for
  // that is one lookup in the gesture's own small map. It matters because every
  // reader here walks the WHOLE scene through `getNode` — a hit test visits
  // every root in z-order — while a gesture names a handful of nodes, so the
  // overwhelming majority of these calls must cost nothing above the graph's
  // own read.
  //
  // The few that ARE named are memoized, which keeps the projection to one per
  // node per view and so guarantees that two reads of the same node cannot come
  // back as two different boxes.
  const projected = new Map<string, BaseNode>();
  const getNode = (id: string): BaseNode | undefined => {
    const node = graph.getNode(id);
    if (node === undefined || !presence.overrides.has(id)) return node;
    const cached = projected.get(id);
    if (cached) return cached;
    const live = projectAuthoredEditNode(
      graph,
      worldTransformCache,
      node,
      presence,
      frame,
    );
    projected.set(id, live);
    return live;
  };

  const getChildren = (parentId: string): BaseNode[] =>
    graph
      .getChildIds(parentId)
      .map(getNode)
      .filter((node): node is BaseNode => node !== undefined);
  const getParent = (id: string): BaseNode | null => {
    const parentId = getNode(id)?.parentId;
    return parentId ? (getNode(parentId) ?? null) : null;
  };
  const getAncestors = (id: string): BaseNode[] => {
    const ancestors: BaseNode[] = [];
    let current = getParent(id);
    while (current) {
      ancestors.push(current);
      current = getParent(current.id);
    }
    return ancestors;
  };
  const getDescendants = (id: string): BaseNode[] => {
    const descendants: BaseNode[] = [];
    const visit = (parentId: string): void => {
      for (const child of getChildren(parentId)) {
        descendants.push(child);
        visit(child.id);
      }
    };
    visit(id);
    return descendants;
  };

  return Object.assign(Object.create(graph) as SceneGraphLike, {
    getNode,
    getNodeLive: getNode,
    getParent,
    getChildren,
    getAncestors,
    getDescendants,
    getAllNodes: () =>
      new Map(
        [...graph.getAllNodes()].flatMap(([id]) => {
          const live = getNode(id);
          return live ? [[id, live] as const] : [];
        }),
      ),
  });
}

/**
 * The ids a gesture has MOVED: the overridden nodes AND their descendants,
 * because a container carries its subtree — a child of a dragged frame has no
 * override of its own and still moves the full distance its parent does.
 */
function liveGestureNodeIds(
  graph: SceneGraphLike,
  presence: GesturePresence | null,
): ReadonlySet<string> {
  if (presence === null || presence.overrides.size === 0) return EMPTY_IDS;
  const ids = new Set<string>();
  for (const id of presence.overrides.keys()) {
    if (graph.getNode(id) === undefined) continue;
    ids.add(id);
    for (const descendant of graph.getDescendants(id)) ids.add(descendant.id);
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
 * them are nowhere near the pointer. Their live AABB answers that for a fraction
 * of the cost — the same bargain the spatial index strikes for the rest of the
 * scene, which is why the moved nodes need their own version of it rather than
 * an exemption from it.
 *
 * It is a linear scan of the moved subtree, not a tree: a gesture moves a
 * handful of nodes, and the one case where it moves hundreds — a container
 * carrying its descendants — is bounded by that container and pays about 0.6 µs
 * a node. If that ever needs to be cheaper, the sharper answer is not a second
 * R-tree but the observation that a node WITHOUT an override of its own is
 * carried rigidly by its nearest overridden ancestor, so the committed index can
 * be asked the search rect mapped BACK through that one matrix.
 *
 * `undefined` when no gesture is in flight, so an idle canvas does no work and
 * takes no branch it did not take before.
 */
export function liveGestureCandidates(
  graph: SceneGraphLike,
  presence: GesturePresence | null,
): ((rect: Bounds) => readonly string[]) | undefined {
  const ids = liveGestureNodeIds(graph, presence);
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
