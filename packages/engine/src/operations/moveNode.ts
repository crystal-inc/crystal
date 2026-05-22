import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { getWorldTransform, getParentWorldOffset } from '../geometry';

/**
 * Reparent a node to a new parent while preserving its absolute world
 * position. Reads the node's current world transform, calls
 * `graph.moveNode`, then writes back the local transform such that the
 * world position is unchanged.
 *
 * Used by wrap/unwrap/absorb operations and layer-drag reparenting where
 * the user's mental model is "this stays where I see it, just gets a new
 * parent."
 */
export function moveNodePreservingWorldPosition(
  graph: SceneGraphLike,
  nodeId: string,
  newParentId: string | null,
  index?: number,
): void {
  const node = graph.getNode(nodeId);
  if (!node) return;

  const worldPos = getWorldTransform(graph, nodeId);
  graph.moveNode(nodeId, newParentId, index);
  const newOffset = getParentWorldOffset(graph, newParentId);
  graph.updateComponent(nodeId, 'transform', {
    x: worldPos.x - newOffset.x,
    y: worldPos.y - newOffset.y,
  });
}
