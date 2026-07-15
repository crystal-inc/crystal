import type { MoveSelectionInput, OperationResult } from '@repo/workspace/operations';
import { moveNodePreservingWorldPosition, maybeAbsorbAfterPlace, pruneEmptyAncestors } from '@repo/engine/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { getLayerTreeOrder } from '@/features/editor/core/utils/getLayerTreeOrder';

/**
 * Internal logic for moveSelection — pure work, no atomic boundary.
 * Use `moveSelection` (without underscore) from external callers.
 *
 * Each node is moved via `moveNodePreservingWorldPosition` so the visual
 * position is preserved under the new parent. After all moves settle,
 * `maybeAbsorbAfterPlace` runs per id so sections sweep overlapping siblings
 * on placement.
 */
export async function _moveSelection(input: MoveSelectionInput): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    if (input.nodeIds.length === 0) return { ok: true };
    const ordered = getLayerTreeOrder(graph, [...input.nodeIds]);
    if (ordered.length === 0) return { ok: true };
    const anchorPos = ordered.indexOf(input.anchorId);
    if (anchorPos < 0) {
      return { ok: false, error: { code: 'move-failed', message: 'anchorId not in nodeIds' } };
    }
    // Snapshot each moved node's OLD parent BEFORE the moves — after the
    // reparent we prune any that can't exist empty (a group), cascading up.
    const oldParents = new Set<string | null>();
    for (const id of ordered) {
      oldParents.add(graph.getNode(id)?.parentId ?? null);
    }
    let cursor = input.dropIndex;
    for (const id of ordered) {
      moveNodePreservingWorldPosition(graph, id, input.targetParentId, cursor);
      cursor++;
    }
    for (const id of ordered) {
      maybeAbsorbAfterPlace(graph, id);
    }
    for (const parentId of oldParents) {
      pruneEmptyAncestors(graph, parentId);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'move-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Canonical moveSelection — explicit typed input, OperationResult envelope.
 * Reparents an anchored multi-selection to `targetParentId` as a contiguous
 * run starting at `dropIndex`, preserving world positions and DFS order.
 *
 * Caller is responsible for `canAcceptChild` pre-flight checks (the layer
 * drag controller does this before invoking — partial drops would be
 * surprising). Frame escape/enter lock bookkeeping stays with the caller
 * since it's a drag-controller concern, not a move concern.
 */
export async function moveSelection(input: MoveSelectionInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  const label = input.nodeIds.length > 1 ? 'Move layers' : 'Move layer';
  return runWorkspaceAction(doc, label, () => _moveSelection(input));
}
