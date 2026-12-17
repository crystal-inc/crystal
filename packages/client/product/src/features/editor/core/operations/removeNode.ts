import type {
  RemoveNodeInput,
  OperationResult,
} from '@repo/workspace/operations';
import { removeNodesPreservingComponentInstances } from '@repo/workspace/operations';
import { AtomicError } from '@repo/workspace';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { TOKEN_GEOMETRY_PROPAGATION } from '@/features/editor/core/tokens/tokenGeometryPropagation';
import {
  executeOperationAction,
  type WorkspaceOperationContext,
} from '@/features/editor/core/workspace/workspaceOperationContext';
import { findScenePage } from '@/features/editor/core/engine/scenePage';

/**
 * Canonical removeNode: multi-target. Removes each given node (and its
 * descendants: `SceneGraph.removeNode` is recursive). Returns failure if ANY
 * id is missing (atomicity: partial removal would leave the document in a
 * mixed state); nothing is removed in that case.
 */
export async function removeNode(
  input: RemoveNodeInput,
  context?: WorkspaceOperationContext,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  try {
    const page = context?.page ?? findScenePage(doc, requireGraph());
    if (!page) {
      return {
        ok: false,
        error: {
          code: 'remove-failed',
          message:
            'Active scene graph does not belong to the current workspace document',
        },
      };
    }

    await executeOperationAction(
      doc,
      'Delete',
      (mutation) =>
        removeNodesPreservingComponentInstances(
          doc,
          mutation,
          { pageId: page.id, nodeIds: input.nodeIds },
          TOKEN_GEOMETRY_PROPAGATION,
        ),
      context,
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
