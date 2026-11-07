import type {
  UnwrapContainerInput,
  OperationResult,
} from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { executeOperationAction } from '@/features/editor/core/workspace/workspaceOperationContext';
import { unwrapContainer as engineUnwrapContainer } from '@repo/engine/operations';
import { getParentingConfig } from '@repo/engine/nodes';

/**
 * Internal logic for unwrapContainer — pure work, no atomic boundary.
 * Use `unwrapContainer` (without underscore) from external callers.
 */
async function _unwrapContainer(
  input: UnwrapContainerInput,
  graph?: SceneGraphLike,
): Promise<OperationResult<{ childIds: NodeId[] }>> {
  try {
    graph ??= requireGraph();
    const promoted: NodeId[] = [];
    for (const id of input.nodeIds) {
      const node = graph.getNode(id);
      if (!node || !getParentingConfig(node).unwrappable) continue;
      const result = engineUnwrapContainer(graph, id);
      if (result) promoted.push(...(result as NodeId[]));
    }
    return { ok: true, data: { childIds: promoted } };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'unwrap-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/**
 * Canonical unwrapContainer — multi-target. For each given id, promotes the
 * container's children to its parent (preserving world positions) then removes
 * the container. Non-unwrappable nodes are skipped silently — callers gate
 * upstream (canvas context menu hides the action when any non-unwrappable
 * node is selected).
 *
 * Returns the aggregated list of promoted child ids across all unwrapped
 * containers. Commits through one `runWorkspaceAction('Ungroup')` so every
 * unwrapped container lands as a single undo step.
 */
export async function unwrapContainer(
  input: UnwrapContainerInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult<{ childIds: NodeId[] }>> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return executeOperationAction(
    doc,
    'Ungroup',
    () => _unwrapContainer(input, context?.graph),
    context,
  );
}
