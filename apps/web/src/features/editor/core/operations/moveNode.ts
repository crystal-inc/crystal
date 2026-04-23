import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { getWorldTransform, getParentWorldOffset } from '@repo/engine/geometry';

export function moveNodePreservingWorldPosition(
  nodeId: string,
  newParentId: string | null,
  index?: number,
): void {
  const state = useSceneStore.getState();
  const graph = requireGraph();
  const node = graph.getNode(nodeId);
  if (!node) return;

  const worldPos = getWorldTransform(graph, nodeId);
  state.moveNode(nodeId, newParentId, index);
  const newOffset = getParentWorldOffset(graph, newParentId);
  state.updateComponent(nodeId, 'transform', {
    x: worldPos.x - newOffset.x,
    y: worldPos.y - newOffset.y,
  });
}
