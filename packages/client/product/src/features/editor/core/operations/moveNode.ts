import type {
  MoveNodeInput,
  OperationResult,
} from '@repo/workspace/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  executeOperationAction,
  type WorkspaceOperationContext,
} from '@/features/editor/core/workspace/workspaceOperationContext';
import { canAcceptChildInGraph } from '@repo/engine/nodes';
import {
  moveNodePreservingWorldPosition,
  pruneEmptyAncestors,
} from '@repo/engine/operations';
import { materializeSceneGeometry } from '@repo/renderer';

/**
 * Internal logic for moveNode — pure work, no atomic boundary.
 * Use `moveNode` (without underscore) from external callers.
 */
async function _moveNode(input: MoveNodeInput): Promise<OperationResult> {
  const graph = requireGraph();
  const node = graph.getNode(input.nodeId);
  if (!node) {
    return {
      ok: false,
      error: {
        code: 'move-failed',
        message: `Node ${input.nodeId} not found`,
      },
    };
  }

  // `SceneGraph.moveNode` writes whatever parent link it is handed — placement
  // rules are the caller's job and nothing downstream catches a caller that skips
  // them. This operation is what `WorkspaceActions.moveNode` exposes, so it is the
  // path a PLUGIN reaches; without this check untrusted code could reparent into a
  // read-only instance, pull a variant out of its set, or build an instance cycle,
  // and the document would just become illegal with no error anywhere.
  if (input.newParentId !== null) {
    const newParent = graph.getNode(input.newParentId);
    if (!newParent) {
      return {
        ok: false,
        error: {
          code: 'move-failed',
          message: `Parent ${input.newParentId} not found`,
        },
      };
    }
    if (!canAcceptChildInGraph(graph, newParent, node)) {
      return {
        ok: false,
        error: {
          code: 'move-failed',
          message: `${newParent.type} ${input.newParentId} cannot accept ${node.type} ${input.nodeId}`,
        },
      };
    }
  }

  // Capture both ancestor islands before topology changes can prune a seed.
  const oldParentId = node.parentId;
  const affectedIds = new Set<string>([input.nodeId]);
  for (const start of [oldParentId, input.newParentId]) {
    let currentId = start;
    while (currentId !== null) {
      affectedIds.add(currentId);
      currentId = graph.getNode(currentId)?.parentId ?? null;
    }
  }
  moveNodePreservingWorldPosition(
    graph,
    input.nodeId,
    input.newParentId,
    input.index,
  );
  if (input.newParentId !== oldParentId) {
    pruneEmptyAncestors(graph, oldParentId);
  }
  materializeSceneGeometry(graph, [...affectedIds]);
  return { ok: true };
}

/**
 * Canonical moveNode — moves a node to a new parent while preserving its
 * world-space transform. Explicit typed input, OperationResult envelope.
 * Delegates to the engine primitive.
 */
export async function moveNode(
  input: MoveNodeInput,
  context?: WorkspaceOperationContext,
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  try {
    return await executeOperationAction(
      doc,
      'Move node',
      () => _moveNode(input),
      context,
    );
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'move-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}
