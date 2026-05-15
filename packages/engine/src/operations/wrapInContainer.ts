import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { createNode } from '../nodes/factory';
import { canAcceptChild } from '../nodes/typeConfig/accessors';
import { NODE_TYPE_CONFIG } from '../nodes/typeConfig/typeRegistry';
import { computeCombinedBounds, getWorldTransform, getParentWorldOffset } from '../geometry';
import type { NodeType } from '../nodes/types';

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
  nodeIds: string[],
  type: Extract<NodeType, 'frame' | 'section'>,
): string | null {
  if (nodeIds.length === 0) return null;

  const bounds = computeCombinedBounds(graph, new Set(nodeIds));
  const parentId = graph.getNode(nodeIds[0]!)?.parentId ?? null;
  const parentOffset = getParentWorldOffset(graph, parentId);

  const overrides = NODE_TYPE_CONFIG[type].parenting.clearsFillsWhenUsedAsWrapper
    ? { fills: { fills: [] } }
    : undefined;
  const wrapper = createNode(type, {
    x: bounds.x - parentOffset.x,
    y: bounds.y - parentOffset.y,
    width: bounds.width,
    height: bounds.height,
  }, overrides);

  // Pre-validate: abort atomically if any node would be an illegal child.
  for (const id of nodeIds) {
    const node = graph.getNode(id);
    if (!node) return null;
    if (!canAcceptChild(wrapper, node)) return null;
  }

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
