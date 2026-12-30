import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import type {
  MoveSelectionInput,
  OperationResult,
} from '@repo/workspace/operations';
import { moveNodePreservingWorldPosition } from '@repo/engine/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { executeOperationAction } from '@/features/editor/core/workspace/workspaceOperationContext';
import { getLayerTreeOrder } from '@/features/editor/core/utils/getLayerTreeOrder';
import type { SceneGeometryProjection } from '@repo/renderer';
import { settleAfterReparent } from './settleAfterReparent';

/**
 * Internal logic for moveSelection: pure work, no atomic boundary.
 * Use `moveSelection` (without underscore) from external callers.
 *
 * Each node is moved via `moveNodePreservingWorldPosition` so the visual
 * position is preserved under the new parent. After all moves,
 * `settleAfterReparent` absorbs, prunes and settles geometry.
 */
export async function _moveSelection(
  input: MoveSelectionInput,
  graph: import('@repo/engine/scene').SceneGraph = requireGraph(),
  projection?: SceneGeometryProjection,
): Promise<OperationResult> {
  if (input.nodeIds.length === 0) return { ok: true };
  const ordered = getLayerTreeOrder(graph, [...input.nodeIds]);
  if (ordered.length === 0) return { ok: true };
  const anchorPos = ordered.indexOf(input.anchorId);
  if (anchorPos < 0) {
    return {
      ok: false,
      error: { code: 'move-failed', message: 'anchorId not in nodeIds' },
    };
  }
  // Snapshot each moved node's OLD parent BEFORE the moves rewrite it.
  const oldParentIds = ordered.map((id) => graph.getNode(id)?.parentId ?? null);
  // `dropIndex` names a slot in the target parent's PRE-move child list, and
  // `moveNode` resolves an index against the list as it stands at that call,
  // so a plain `cursor++` drifts as soon as a moved id already lives in that
  // parent (its departure shifts every later index). Anchor the run to the
  // nearest sibling BELOW the slot that isn't moving, then chain: each moved
  // node becomes the anchor for the next, which keeps the run contiguous
  // whether this is a reparent or a reorder in place.
  const targetSiblings = graph.getChildIds(input.targetParentId ?? null);
  const moving = new Set<string>(ordered);
  let anchorBelowId: string | null = null;
  for (
    let i = Math.min(input.dropIndex, targetSiblings.length) - 1;
    i >= 0;
    i--
  ) {
    const candidate = targetSiblings[i]!;
    if (!moving.has(candidate)) {
      anchorBelowId = candidate;
      break;
    }
  }
  graph.batchUpdate(() => {
    for (const id of ordered) {
      const siblings = graph.getChildIds(input.targetParentId ?? null);
      const anchorAt =
        anchorBelowId === null ? -1 : siblings.indexOf(anchorBelowId);
      const index =
        anchorBelowId === null
          ? 0
          : anchorAt === -1
            ? siblings.length
            : anchorAt + 1;
      moveNodePreservingWorldPosition(graph, id, input.targetParentId, index);
      anchorBelowId = id;
    }
  });
  settleAfterReparent(
    graph,
    {
      movedIds: ordered,
      oldParentIds,
      targetParentId: input.targetParentId,
      previousTargetSiblings: targetSiblings,
    },
    projection,
  );
  return { ok: true };
}

/**
 * Canonical moveSelection: explicit typed input, OperationResult envelope.
 * Reparents an anchored multi-selection to `targetParentId` as a contiguous
 * run starting at `dropIndex`, preserving world positions and DFS order.
 *
 * Caller is responsible for `canAcceptChild` pre-flight checks (the layer
 * drag controller does this before invoking: partial drops would be
 * surprising). Frame escape/enter lock bookkeeping stays with the caller
 * since it's a drag-controller concern, not a move concern.
 */
export async function moveSelection(
  input: MoveSelectionInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc)
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  const label = input.nodeIds.length > 1 ? 'Move layers' : 'Move layer';
  try {
    return await executeOperationAction(
      doc,
      label,
      () => _moveSelection(input, context?.graph, context?.geometryProjection),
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
