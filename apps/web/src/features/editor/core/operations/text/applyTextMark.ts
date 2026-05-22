import type { OperationResult } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { applyMarkToYFragment } from '@repo/engine/nodes/text/markOps';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { editLabelFor } from '@/features/editor/core/constants/editLabels';

export interface ApplyTextMarkInput {
  readonly nodeIds: readonly NodeId[];
  readonly markName: string;
  readonly value: unknown;
  readonly variableRef?: string | null;
  readonly range?: { from: number; to: number };
}

/**
 * Internal logic for applyTextMark — pure work, no atomic boundary.
 * Use `applyTextMark` (without underscore) from external callers.
 * Exported for sibling ops to compose without re-entering an atomic.
 */
export function _applyTextMark(input: ApplyTextMarkInput): OperationResult {
  try {
    const graph = requireGraph();
    if (input.nodeIds.length === 0) return { ok: true };
    const options = { variableRef: input.variableRef, range: input.range };
    for (const id of input.nodeIds) {
      const node = graph.getNode(id);
      if (!node?.components.text) continue;
      applyMarkToYFragment(node.components.text.doc, input.markName, input.value, options);
    }
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: { code: 'apply-text-mark-failed', message: e instanceof Error ? e.message : String(e) },
    };
  }
}

/**
 * Canonical applyTextMark — writes an inline mark (fontSize, fontFamily,
 * lineHeight, color, …) into each target text node's Y.XmlFragment. The label
 * comes from `editLabelFor(markName)` so per-property undo descriptions match
 * the rest of the property panel. Nodes without a text component are skipped
 * silently — callers needn't pre-filter.
 */
export async function applyTextMark(input: ApplyTextMarkInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  return doc.atomic(editLabelFor(input.markName), () => _applyTextMark(input));
}
