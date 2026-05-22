import type { OperationResult } from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { requireGraph, useSceneStore } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { getLayerTreeOrder } from '@/features/editor/core/utils/getLayerTreeOrder';

export interface RenameSelectionInput {
  nodeIds: readonly NodeId[];
  /**
   * Pattern applied to each selected node in DFS order:
   *  - `"Card %n of 3"` → `%n` replaced with the 1-based DFS index
   *  - `"Card"` (no `%n`) → auto-suffixed: `"Card 1"`, `"Card 2"`, …
   */
  pattern: string;
}

/**
 * Internal logic for renameSelection — pure work, no atomic boundary.
 * Use `renameSelection` (without underscore) from external callers.
 */
export async function _renameSelection(input: RenameSelectionInput): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    if (input.nodeIds.length === 0) return { ok: true };
    const ordered = getLayerTreeOrder(graph, [...input.nodeIds]);
    const hasPlaceholder = input.pattern.includes('%n');
    const { updateNode } = useSceneStore.getState();
    ordered.forEach((id, i) => {
      const name = hasPlaceholder
        ? input.pattern.replaceAll('%n', String(i + 1))
        : `${input.pattern} ${i + 1}`;
      updateNode(id, { name });
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'rename-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Canonical renameSelection — explicit typed input, OperationResult envelope.
 * Applies a DFS-ordered rename pattern (or auto-suffix) across the selection
 * in a single labeled atomic, so the whole rename collapses to one undo step.
 *
 * The single-node path is handled here too — when `nodeIds.length === 1`,
 * the pattern is still expanded with `%n` → `1` (or auto-suffixed `"Card 1"`).
 * Callers that need raw single-node rename (no suffix, no `%n` expansion)
 * should call `graph.updateNode(id, { name })` inside their own atomic.
 */
export async function renameSelection(input: RenameSelectionInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  const label = input.nodeIds.length > 1 ? 'Rename layers' : 'Rename layer';
  return doc.atomic(label, () => _renameSelection(input));
}
