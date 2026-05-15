import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { getWorldTransform, getParentWorldOffset } from '../geometry';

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
