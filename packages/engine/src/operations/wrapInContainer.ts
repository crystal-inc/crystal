import { assignNumberedNodeNames } from './assignNumberedNodeNames';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { createNode } from '../nodes/factory';
import {
  canAcceptChildInGraph,
  getWrappingDefinitionByType,
} from '../nodes/typeConfig/accessors';
import {
  boundsFromPoints,
  computeCombinedBounds,
  getNodeBoundsRelativeToAncestor,
  localPoseUnderParent,
} from '../geometry';
import type { Bounds, Point } from '../geometry';
import type { NodeType } from '../nodes/types';
import { pruneEmptyAncestors } from './pruneEmptyAncestors';

/**
 * Deepest ancestor common to EVERY node in `ids`, or `null` (document root)
 * when the selection spans disjoint subtrees. Each node's root→parent ancestor
 * path is compared position-by-position; the last shared entry is the deepest
 * common ancestor. A node is never its own ancestor, so selecting a container
 * plus a node inside it resolves to that container's parent (both are then
 * pulled into the wrapper as siblings).
 */
function deepestCommonAncestorId(
  graph: SceneGraphLike,
  ids: readonly string[],
): string | null {
  // getAncestors is nearest-first ([parent, …, root]); reverse to root-first.
  const paths = ids.map((id) =>
    graph
      .getAncestors(id)
      .map((a) => a.id)
      .reverse(),
  );
  let depth = Infinity;
  for (const p of paths) depth = Math.min(depth, p.length);

  let common: string | null = null;
  for (let i = 0; i < depth; i++) {
    const candidate = paths[0]![i]!;
    if (!paths.every((p) => p[i] === candidate)) break;
    common = candidate;
  }
  return common;
}

/**
 * Wraps the given nodes in a new container node (frame, section, or group).
 *
 * The wrapper is placed at the selection's DEEPEST COMMON ANCESTOR (the
 * document root when the selection spans disjoint subtrees), and every node,
 * regardless of its original parent, is reparented into it keeping its
 * on-screen (world) position. A same-parent selection resolves its common
 * ancestor to that shared parent, so it behaves exactly as before.
 *
 * If the common ancestor cannot legally hold the wrapper type (e.g. a
 * `section` wrapper whose common ancestor is a plain frame: a section may only
 * live under a section or the root), the placement walks UP to the nearest
 * accepting ancestor; the root always accepts a non-`rootOnly` wrapper.
 *
 * Returns the new container's id, or `null` when `nodeIds` is empty, a node is
 * missing, or any node cannot be a legal child of the wrapper (e.g. a
 * `rootOnly` slice).
 */
export function wrapInContainer(
  graph: SceneGraphLike,
  nodeIds: string[],
  type: Extract<NodeType, 'frame' | 'section' | 'group'>,
  nameBase?: string,
): string | null {
  if (nodeIds.length === 0) return null;

  const nodes = nodeIds.map((id) => graph.getNode(id));
  if (nodes.some((n) => n == null)) return null;
  const oldParentIds = new Set(nodes.map((node) => node!.parentId));

  const bounds = computeCombinedBounds(graph, new Set(nodeIds));

  const removeDefaultFills =
    getWrappingDefinitionByType(
      type,
    ).removesDefaultFillsWhenWrappingExistingNodes;
  const wrapper = createNode(type, {
    transform: {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      rotation: 0,
    },
    ...(removeDefaultFills && { fills: { fills: [] } }),
  });

  // Every selected node must be a legal child of the wrapper (e.g. a rootOnly
  // slice is rejected). Abort atomically BEFORE any mutation.
  for (const node of nodes) {
    if (!canAcceptChildInGraph(graph, wrapper, node!)) return null;
  }

  // Wrapper parent = the deepest common ancestor that accepts the wrapper type,
  // walking up when it (or an intermediate ancestor) rejects it. The root
  // always accepts a non-rootOnly wrapper, so this terminates at `null`.
  let parentId: string | null = deepestCommonAncestorId(graph, nodeIds);
  while (parentId != null) {
    const parentNode = graph.getNode(parentId);
    if (parentNode == null) {
      parentId = null;
      break;
    }
    if (canAcceptChildInGraph(graph, parentNode, wrapper)) break;
    parentId = parentNode.parentId ?? null;
  }

  // Everything below is measured in the WRAPPER PARENT's local space, which is
  // the space the wrapper's own transform is stored in. The world AABB used to
  // size the wrapper above is only correct while that parent is unrotated: a
  // world-axis box is not a parent-axis box once the chain turns. So the
  // selection is re-measured against the parent's axes and the wrapper is
  // re-boxed onto it.
  const localBounds = boundsInParentSpace(graph, nodeIds, parentId);
  wrapper.components.transform.x = localBounds.x;
  wrapper.components.transform.y = localBounds.y;
  wrapper.components.transform.width = localBounds.width;
  wrapper.components.transform.height = localBounds.height;

  // Resolved BEFORE any mutation, so the values are read from a graph nobody is
  // part-way through rewriting. Ordering is not the reason: `SceneGraph.getNode`
  // reads the shadow, which is rebuilt only in the post-transaction
  // `observeDeep` phase, so every read inside the `batchUpdate` below would see
  // pre-batch state anyway; a selection holding both a container and its own
  // descendant cannot make the loop order-dependent either way. Hoisting the
  // reads simply stops the result from RESTING on that staleness.
  //
  // NOTE: cannot use `moveNodePreservingWorldPosition` here; the wrapper is
  // added in the same transaction, so Yjs defers the shadow rebuild and the
  // wrapper's own world transform reads as the pre-batch state. Instead each
  // node is placed relative to the wrapper's KNOWN local box: the wrapper is
  // unrotated inside the parent, so subtracting its parent-local origin from
  // the node's parent-local position is exact, whatever parent the node came
  // from (cross-parent safe). The pose carries orientation too: a node pulled
  // out of a rotated frame keeps the angle it is drawn at.
  const localPoses = new Map(
    nodes.map((node) => [
      node!.id,
      localPoseUnderParent(graph, node!.id, parentId),
    ]),
  );

  const slot = topmostSlot(graph, nodeIds, parentId);

  graph.batchUpdate(() => {
    assignNumberedNodeNames(graph, [wrapper], nameBase);
    graph.addNode(wrapper, parentId, slot, {
      preserveFractionalTransform: true,
    });
    for (const node of nodes) {
      const pose = localPoses.get(node!.id)!;
      graph.moveNode(node!.id, wrapper.id);
      graph.updateComponent(
        node!.id,
        'transform',
        {
          ...pose,
          x: pose.x - localBounds.x,
          y: pose.y - localBounds.y,
        },
        { preserveFractionalTransform: true },
      );
    }
    for (const oldParentId of oldParentIds) {
      pruneEmptyAncestors(graph, oldParentId);
    }
  });

  return wrapper.id;
}

/**
 * Where the wrapper goes among `parentId`'s children: the slot of the topmost
 * wrapped branch, so wrapping never reorders a flow or lifts the stacking.
 * `undefined` (append) when no wrapped node sits under `parentId`.
 */
function topmostSlot(
  graph: SceneGraphLike,
  ids: readonly string[],
  parentId: string | null,
): number | undefined {
  const siblings = graph.getChildIds(parentId);
  let slot = -1;
  for (const id of ids) {
    let branch = graph.getNode(id);
    while (branch && branch.parentId !== parentId) {
      branch = branch.parentId ? graph.getNode(branch.parentId) : undefined;
    }
    if (branch) slot = Math.max(slot, siblings.indexOf(branch.id));
  }
  return slot < 0 ? undefined : slot;
}

/**
 * AABB enclosing `ids`, measured along `parentId`'s axes (world axes when it is
 * `null`). Mirrors `computeCombinedBounds`' union rule, two opposite corners
 * per node, so a root-level wrap produces byte-identical numbers to it.
 */
function boundsInParentSpace(
  graph: SceneGraphLike,
  ids: readonly string[],
  parentId: string | null,
): Bounds {
  if (parentId === null) return computeCombinedBounds(graph, new Set(ids));

  const points: Point[] = [];
  for (const id of ids) {
    const b = getNodeBoundsRelativeToAncestor(graph, id, parentId);
    points.push({ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y + b.height });
  }
  return boundsFromPoints(points);
}
