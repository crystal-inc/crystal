import type { MoveNodeInput, OperationResult } from '@repo/workspace/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { moveNodePreservingWorldPosition, pruneEmptyAncestors } from '@repo/engine/operations';

/**
 * Internal logic for moveNode — pure work, no atomic boundary.
 * Use `moveNode` (without underscore) from external callers.
 */
async function _moveNode(input: MoveNodeInput): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    if (!graph.getNode(input.nodeId)) {
      return { ok: false, error: { code: 'move-failed', message: `Node ${input.nodeId} not found` } };
    }

    // Snapshot the OLD parent before the move so we can prune it if this
    // reparent-out leaves a container that can't exist empty (a group).
    const oldParentId = graph.getNode(input.nodeId)?.parentId ?? null;
    moveNodePreservingWorldPosition(graph, input.nodeId, input.newParentId, input.index);
    if (input.newParentId !== oldParentId) {
      pruneEmptyAncestors(graph, oldParentId);
    }
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: { code: 'move-failed', message: e instanceof Error ? e.message : String(e) },
    };
  }
}

/**
 * Canonical moveNode — moves a node to a new parent while preserving its
 * world-space transform. Explicit typed input, OperationResult envelope.
 * Delegates to the engine primitive.
 */
export async function moveNode(input: MoveNodeInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Move node', () => _moveNode(input));
}
