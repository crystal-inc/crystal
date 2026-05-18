import type { UnwrapContainerInput, OperationResult } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { unwrapContainer as engineUnwrapContainer } from '@repo/engine/operations';

/**
 * Canonical unwrapContainer — explicit typed input, OperationResult envelope.
 * Promotes a container's children to its parent (preserving world positions)
 * then removes the container. Delegates to the engine primitive.
 */
export async function unwrapContainer(input: UnwrapContainerInput): Promise<OperationResult<{ childIds: NodeId[] }>> {
  try {
    const graph = requireGraph();
    const childIds = engineUnwrapContainer(graph, input.nodeId);
    if (childIds === null) {
      return { ok: false, error: { code: 'unwrap-failed', message: 'one or more children cannot be placed at the grandparent level' } };
    }
    return { ok: true, data: { childIds: childIds as NodeId[] } };
  } catch (e) {
    return { ok: false, error: { code: 'unwrap-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}
