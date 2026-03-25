import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { getWorldTransform, getParentWorldOffset } from '@repo/engine/geometry';

export function moveNodePreservingWorldPosition(
  nodeId: string,
  newParentId: string | null,
  index?: number,
): void {
  const state = useSceneStore.getState();
  const graph = state.graph;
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
