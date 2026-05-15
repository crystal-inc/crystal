import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { moveNodePreservingWorldPosition } from './moveNode';

/**
 * Promotes a container's children up to its parent (preserving absolute
 * world positions) then removes the container.
 */
export function unwrapContainer(graph: SceneGraphLike, containerId: string): void {
  const container = graph.getNode(containerId);
  if (!container) return;

  const parentId = container.parentId;
  const childIds = [...graph.getChildIds(containerId)];

  for (const childId of childIds) {
    moveNodePreservingWorldPosition(graph, childId, parentId);
  }
  graph.removeNode(containerId);
}
