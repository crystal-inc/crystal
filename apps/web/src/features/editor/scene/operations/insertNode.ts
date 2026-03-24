import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { findFrameAtPoint } from '@repo/engine/scene';
import { getParentWorldOffset } from '@repo/engine/geometry';
import type { BaseNode } from '@repo/engine/nodes';

export function insertNode(node: BaseNode, startX: number, startY: number): void {
  const state = useSceneStore.getState();
  const frameId = findFrameAtPoint(state.graph, startX, startY);

  if (frameId) {
    const offset = getParentWorldOffset(state.graph, frameId);
    const t = node.components.transform;
    const adjusted: BaseNode = {
      ...node,
      components: {
        ...node.components,
        transform: { ...t, x: t.x - offset.x, y: t.y - offset.y },
      },
    };
    state.addNode(adjusted, frameId);
  } else {
    state.addNode(node);
  }
}
