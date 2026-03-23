import { useSceneStore } from '@/store/scene';
import { getWorldTransform } from '@/utils/worldTransform';
import { getParentWorldOffset } from '@/utils/bounds';

// Moves a node to a new parent while preserving its visual world-space position.
// Adjusts local coordinates so the node doesn't jump on the canvas after reparenting.
export function moveNodePreservingWorldPosition(
  nodeId: string,
  newParentId: string | null,
  index: number,
): void {
  const state = useSceneStore.getState();
  const worldPos = getWorldTransform(state.nodes, nodeId);
  state.moveNode(nodeId, newParentId, index);
  const offset = getParentWorldOffset(state.nodes, newParentId);
  state.updateNode(nodeId, { x: worldPos.x - offset.x, y: worldPos.y - offset.y });
}
