import type {
  WrapInContainerInput,
  OperationResult,
} from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  executeOperationAction,
  type WorkspaceOperationContext,
} from '@/features/editor/core/workspace/workspaceOperationContext';
import {
  wrapInContainer as engineWrapInContainer,
  maybeAbsorbAfterPlace,
} from '@repo/engine/operations';

/**
 * Internal logic for wrapInContainer — pure work, no atomic boundary.
 * Use `wrapInContainer` (without underscore) from external callers.
 */
export async function _wrapInContainer(
  input: WrapInContainerInput,
): Promise<OperationResult<{ containerId: NodeId }>> {
  try {
    const nodeIds = [...input.nodeIds];
    if (nodeIds.length === 0) {
      return {
        ok: false,
        error: { code: 'wrap-failed', message: 'nodeIds is empty' },
      };
    }

    const type = input.type ?? 'frame';
    const graph = requireGraph();

    const containerId = engineWrapInContainer(graph, nodeIds, type);
    if (containerId === null) {
      return {
        ok: false,
        error: { code: 'wrap-failed', message: 'no nodes to wrap' },
      };
    }

    maybeAbsorbAfterPlace(graph, containerId);

    return { ok: true, data: { containerId: containerId as NodeId } };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'wrap-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/**
 * Canonical wrapInContainer — explicit typed input, OperationResult envelope.
 * Delegates to the engine primitive; the orchestrator's only job is typed-input
 * → engine call → OperationResult envelope.
 */
export async function wrapInContainer(
  input: WrapInContainerInput,
  context?: WorkspaceOperationContext,
): Promise<OperationResult<{ containerId: NodeId }>> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return executeOperationAction(
    doc,
    'Wrap in container',
    () => _wrapInContainer(input),
    context,
  );
}
