import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { findFrameAtPoint } from '@repo/engine/scene';
import { getParentWorldOffset } from '@repo/engine/geometry';
import type { BaseNode } from '@repo/engine/nodes';
import { maybeAbsorbAfterPlace } from '@repo/engine/operations';

export function insertNode(node: BaseNode, startX: number, startY: number): void {
  const state = useSceneStore.getState();
  const frameId = findFrameAtPoint(requireGraph(), startX, startY);

  if (frameId) {
    const offset = getParentWorldOffset(requireGraph(), frameId);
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
  maybeAbsorbAfterPlace(requireGraph(), node.id);
}
