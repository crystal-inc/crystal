import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { createNode } from '../nodes/factory';
import {
  canAcceptChildInGraph,
  getWrappingDefinitionByType,
} from '../nodes/typeConfig/accessors';
import { computeCombinedBounds, getWorldTransform, getParentWorldOffset } from '../geometry';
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
function deepestCommonAncestorId(graph: SceneGraphLike, ids: readonly string[]): string | null {
  // getAncestors is nearest-first ([parent, …, root]); reverse to root-first.
  const paths = ids.map((id) => graph.getAncestors(id).map((a) => a.id).reverse());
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
 * document root when the selection spans disjoint subtrees), and every node —
 * regardless of its original parent — is reparented into it keeping its
 * on-screen (world) position. A same-parent selection resolves its common
 * ancestor to that shared parent, so it behaves exactly as before.
 *
 * If the common ancestor cannot legally hold the wrapper type (e.g. a
 * `section` wrapper whose common ancestor is a plain frame — a section may only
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
): string | null {
  if (nodeIds.length === 0) return null;

  const nodes = nodeIds.map((id) => graph.getNode(id));
  if (nodes.some((n) => n == null)) return null;
  const oldParentIds = new Set(nodes.map((node) => node!.parentId));

  const bounds = computeCombinedBounds(graph, new Set(nodeIds));

  const removeDefaultFills =
    getWrappingDefinitionByType(type)
      .removesDefaultFillsWhenWrappingExistingNodes;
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

  const parentOffset = getParentWorldOffset(graph, parentId);
  wrapper.components.transform.x = bounds.x - parentOffset.x;
  wrapper.components.transform.y = bounds.y - parentOffset.y;

  // NOTE: cannot use `moveNodePreservingWorldPosition` here — the wrapper is
  // added in the same transaction, so Yjs defers the shadow rebuild and
  // `getParentWorldOffset(wrapper.id)` reads the pre-batch state (no wrapper)
  // and returns (0,0). We use the wrapper's known world position (`bounds`)
  // directly: each node's local offset is `worldPos - bounds`, which preserves
  // its on-screen position whatever parent it came from (cross-parent safe).
  graph.batchUpdate(() => {
    graph.addNode(wrapper, parentId);
    for (const node of nodes) {
      const world = getWorldTransform(graph, node!.id);
      graph.moveNode(node!.id, wrapper.id);
      graph.updateComponent(node!.id, 'transform', {
        x: world.x - bounds.x,
        y: world.y - bounds.y,
      });
    }
    for (const oldParentId of oldParentIds) {
      pruneEmptyAncestors(graph, oldParentId);
    }
  });

  return wrapper.id;
}
