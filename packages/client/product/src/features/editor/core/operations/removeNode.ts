import type { RemoveNodeInput, OperationResult } from '@repo/workspace/operations';
import { removeNodesPreservingComponentInstances } from '@repo/engine/operations';
import type { SceneGraphLike } from '@repo/engine/scene';
import { AtomicError } from '@repo/workspace';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { findScenePage } from '@/features/editor/core/engine/scenePage';

/**
 * Internal logic for removeNode — pure work, no atomic boundary.
 * Use `removeNode` (without underscore) from external callers.
 */
function _removeNode(graph: SceneGraphLike, input: RemoveNodeInput): void {
  for (const id of input.nodeIds) {
    if (!graph.getNode(id)) throw new Error(`Node ${id} not found`);
  }
  removeNodesPreservingComponentInstances(graph, input.nodeIds);
}

/**
 * Canonical removeNode — multi-target. Removes each given node (and its
 * descendants — `SceneGraph.removeNode` is recursive). Returns failure if ANY
 * id is missing (atomicity — partial removal would leave the document in a
 * mixed state); nothing is removed in that case.
 */
export async function removeNode(input: RemoveNodeInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  try {
    const graph = requireGraph();
    const page = findScenePage(doc, graph);
    if (!page) {
      return {
        ok: false,
        error: {
          code: 'remove-failed',
          message: 'Active scene graph does not belong to the current workspace document',
        },
      };
    }

    await runWorkspaceAction(doc, 'Delete', (mutation) =>
      _removeNode(mutation.scene(page.id), input),
    );
    return { ok: true };
  } catch (cause) {
    const failure = cause instanceof AtomicError ? cause.cause : cause;
    return {
      ok: false,
      error: {
        code: 'remove-failed',
        message: failure instanceof Error ? failure.message : String(failure),
        cause,
      },
    };
  }
}
