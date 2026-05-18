import type { MoveNodeInput, OperationResult } from '@repo/workspace/surface';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { moveNodePreservingWorldPosition } from '@repo/engine/operations';

/**
 * Canonical moveNode — moves a node to a new parent while preserving its
 * world-space transform. Explicit typed input, OperationResult envelope.
 * Delegates to the engine primitive.
 */
export async function moveNode(input: MoveNodeInput): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    if (!graph.getNode(input.nodeId)) {
      return { ok: false, error: { code: 'move-failed', message: `Node ${input.nodeId} not found` } };
    }

    moveNodePreservingWorldPosition(graph, input.nodeId, input.newParentId, input.index);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: { code: 'move-failed', message: e instanceof Error ? e.message : String(e) },
    };
  }
}
