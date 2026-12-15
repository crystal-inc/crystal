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
import { moveNodePreservingWorldPosition } from '@repo/engine/operations';
import type { SceneGraph } from '@repo/engine/scene';
import type { SceneGeometryProjection } from '@repo/renderer';
import { isLayerDropNoOp } from '@/features/editor/core/utils/layerDropIndex';
import { settleAfterReparent } from './settleAfterReparent';

/**
 * Internal logic for moveNode: pure work, no atomic boundary.
 * Use `moveNode` (without underscore) from external callers; the Layers panel
 * calls this inside its own `Move layer` action.
 */
export async function _moveNode(
  input: MoveNodeInput,
  graph: SceneGraph = requireGraph(),
  projection?: SceneGeometryProjection,
): Promise<OperationResult> {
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

  // `SceneGraph.moveNode` writes whatever parent link it is handed: placement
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

  const oldParentId = node.parentId;
  let absorbSections = true;
  if (node.type === 'section' && oldParentId === input.newParentId) {
    const siblings = graph.getChildIds(oldParentId);
    // The move primitive treats an omitted or oversized index as append.
    const index = Math.min(input.index ?? siblings.length, siblings.length);
    absorbSections = !isLayerDropNoOp(siblings, input.nodeId, index);
  }
  moveNodePreservingWorldPosition(
    graph,
    input.nodeId,
    input.newParentId,
    input.index,
  );
  settleAfterReparent(
    graph,
    {
      movedIds: [input.nodeId],
      oldParentIds: [oldParentId],
      targetParentId: input.newParentId,
      absorbSections,
    },
    projection,
  );
  return { ok: true };
}

/**
 * Canonical moveNode: moves a node to a new parent while preserving its
 * world-space transform, then runs `settleAfterReparent`. Explicit typed
 * input, OperationResult envelope.
 */
export async function moveNode(
  input: MoveNodeInput,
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
    return await executeOperationAction(
      doc,
      'Move node',
      () => _moveNode(input, context?.graph),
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
