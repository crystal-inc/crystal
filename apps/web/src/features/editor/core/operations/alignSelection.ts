import type { OperationResult } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { alignNodes } from '@repo/engine/operations';
import { requireGraph, useSceneStore } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';

export interface AlignSelectionInput {
  nodeIds: readonly NodeId[];
  axis: 'horizontal' | 'vertical';
  anchor: 'start' | 'center' | 'end';
}

const ANCHOR_LABELS: Record<'horizontal' | 'vertical', Record<'start' | 'center' | 'end', string>> = {
  horizontal: { start: 'Align left', center: 'Align center H', end: 'Align right' },
  vertical: { start: 'Align top', center: 'Align center V', end: 'Align bottom' },
};

/**
 * Internal logic for alignSelection — pure work, no atomic boundary.
 * Use `alignSelection` (without underscore) from external callers.
 */
export async function _alignSelection(input: AlignSelectionInput): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    const deltas = alignNodes(graph, [...input.nodeIds], input.axis, input.anchor);
    if (deltas.size === 0) return { ok: true };
    const { updateComponent } = useSceneStore.getState();
    for (const [id, partial] of deltas) updateComponent(id, 'transform', partial);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'align-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Canonical alignSelection — explicit typed input, OperationResult envelope.
 * Delegates to the engine `alignNodes` primitive; this orchestrator's only
 * job is typed-input → engine call → batched-write → OperationResult.
 */
export async function alignSelection(input: AlignSelectionInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  return doc.atomic(ANCHOR_LABELS[input.axis][input.anchor], () => _alignSelection(input));
}
