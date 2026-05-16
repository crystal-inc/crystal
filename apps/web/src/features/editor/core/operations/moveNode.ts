import type { MoveNodeInput, OperationResult } from '@repo/workspace/surface';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { getWorldTransform, getParentWorldOffset } from '@repo/engine/geometry';

/**
 * Canonical moveNode — moves a node to a new parent while preserving its
 * world-space transform. Explicit typed input, OperationResult envelope.
 */
export async function moveNode(input: MoveNodeInput): Promise<OperationResult> {
  try {
    const state = useSceneStore.getState();
    const graph = requireGraph();
    const node = graph.getNode(input.nodeId);
    if (!node) return { ok: false, error: { code: 'move-failed', message: `Node ${input.nodeId} not found` } };

    const worldPos = getWorldTransform(graph, input.nodeId);
    state.moveNode(input.nodeId, input.newParentId, input.index);
    const newOffset = getParentWorldOffset(graph, input.newParentId);
    state.updateComponent(input.nodeId, 'transform', {
      x: worldPos.x - newOffset.x,
      y: worldPos.y - newOffset.y,
    });
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: { code: 'move-failed', message: e instanceof Error ? e.message : String(e) },
    };
  }
}
