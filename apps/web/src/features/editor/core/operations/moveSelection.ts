import type { OperationResult } from '@repo/engine/operations';
import type { NodeId } from '@repo/engine/nodes';
import { moveNodePreservingWorldPosition, maybeAbsorbAfterPlace } from '@repo/engine/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { getLayerTreeOrder } from '@/features/editor/core/utils/getLayerTreeOrder';

export interface MoveSelectionInput {
  nodeIds: readonly NodeId[];
  /**
   * The grabbed row — the user's intended landing anchor. Items before it in
   * DFS order are placed in front of it under the same parent; items after
   * are placed behind. The chunk lands as a contiguous run starting at
   * `dropIndex`.
   */
  anchorId: NodeId;
  targetParentId: NodeId | null;
  dropIndex: number;
}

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
    let cursor = input.dropIndex;
    for (const id of ordered) {
      moveNodePreservingWorldPosition(graph, { nodeId: id, newParentId: input.targetParentId, index: cursor });
      cursor++;
    }
    for (const id of ordered) {
      maybeAbsorbAfterPlace(graph, id);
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
  return doc.atomic(label, () => _moveSelection(input));
}
