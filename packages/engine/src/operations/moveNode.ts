import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { localPoseUnderParent } from '../geometry';
/**
 * Reparent a node while preserving its world placement: position AND
 * orientation. Under a new parent oriented differently from the old one
 * (rotated, skewed or mirrored), the node's own rotation/skew/flip are
 * re-derived so it does not turn on screen (`localPoseUnderParent`).
 *
 * Used by wrap/unwrap/absorb operations and layer-drag reparenting where
 * the user's mental model is "this stays where I see it, just gets a new
 * parent."
 *
 * The target pose is resolved BEFORE the move: `localPoseUnderParent`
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

  const pose = localPoseUnderParent(graph, nodeId, newParentId);
  graph.moveNode(nodeId, newParentId, index);
  graph.updateComponent(nodeId, 'transform', pose);
}
