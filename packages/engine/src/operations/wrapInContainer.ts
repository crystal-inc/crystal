import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { createNode } from '../nodes/factory';
import { canAcceptChildInGraph, getCreationConfigByType } from '../nodes/typeConfig/accessors';
import { computeCombinedBounds, getWorldTransform, getParentWorldOffset } from '../geometry';
import type { WrapInContainerInput } from './types';

/**
 * Wraps the given nodes in a new container node (frame or section) placed at
 * their combined bounding box. The container becomes a sibling of the first
 * node's parent, and every wrapped node is reparented into it with local
 * coordinates recomputed so their on-screen positions stay identical.
 *
 * Returns the new container's id, or `null` if `nodeIds` is empty.
 */
export function wrapInContainer(
  graph: SceneGraphLike,
  input: WrapInContainerInput,
): string | null {
  const { nodeIds } = input;
  const type = input.type ?? 'frame';
  if (nodeIds.length === 0) return null;

  // Pre-validate: all nodes must share the same parent.
  const firstNode = graph.getNode(nodeIds[0]!);
  if (!firstNode) return null;
  const sharedParentId = firstNode.parentId ?? null;
  for (const id of nodeIds) {
    if ((graph.getNode(id)?.parentId ?? null) !== sharedParentId) return null;
  }

  const bounds = computeCombinedBounds(graph, new Set([...nodeIds]));
  const parentId = sharedParentId;
  const parentOffset = getParentWorldOffset(graph, parentId);

  const clearFills = getCreationConfigByType(type).clearsFillsWhenUsedAsWrapper;
  const wrapper = createNode(type, {
    transform: {
      x: bounds.x - parentOffset.x,
      y: bounds.y - parentOffset.y,
      width: bounds.width,
      height: bounds.height,
    },
    ...(clearFills && { fills: { fills: [] } }),
  });

  // Pre-validate: abort atomically if any node would be an illegal child.
  for (const id of nodeIds) {
    const node = graph.getNode(id);
    if (!node) return null;
    if (!canAcceptChildInGraph(graph, wrapper, node)) return null;
  }

  // NOTE: cannot use `moveNodePreservingWorldPosition` here because the wrapper
  // is added in the same `batchUpdate` — Yjs defers the shadow rebuild, so
  // `getParentWorldOffset(wrapper.id)` reads the pre-batch state (no wrapper)
  // and returns (0,0). We use the wrapper's known world bounds directly.
  graph.batchUpdate(() => {
    graph.addNode(wrapper, parentId);
    for (const id of nodeIds) {
      const world = getWorldTransform(graph, id);
      graph.moveNode(id, wrapper.id);
      graph.updateComponent(id, 'transform', {
        x: world.x - bounds.x,
        y: world.y - bounds.y,
      });
    }
  });

  return wrapper.id;
}
