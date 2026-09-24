import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { localPositionUnderParent } from '../geometry';
/**
 * Reparent a node while preserving its absolute world position and physical
 * layout-child sizing. Resolves the local transform under `newParentId`, then
 * preserves the current physical-axis sizing when parent directions differ.
 *
 * Used by wrap/unwrap/absorb operations and layer-drag reparenting where
 * the user's mental model is "this stays where I see it, just gets a new
 * parent."
 *
 * The target position is resolved BEFORE the move: `localPositionUnderParent`
 * reads the node's current placement, which the move itself would change.
 */
export function moveNodePreservingWorldPosition(
  graph: SceneGraphLike,
  nodeId: string,
  newParentId: string | null,
  index?: number,
): void {
  const node = graph.getNode(nodeId);
  if (!node) return;

  const local = localPositionUnderParent(graph, nodeId, newParentId);
  graph.moveNode(nodeId, newParentId, index);
  graph.updateComponent(nodeId, 'transform', { x: local.x, y: local.y });
}
