import type { ConvertNodeTypeInput, OperationResult } from '@repo/workspace/surface';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { convertNodeType as engineConvertNodeType } from '@repo/engine/operations';

/**
 * Internal logic for convertNodeType — pure work, no atomic boundary.
 * Use `convertNodeType` (without underscore) from external callers.
 */
async function _convertNodeType(input: ConvertNodeTypeInput): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    for (const id of input.nodeIds) {
      if (!engineConvertNodeType(graph, id, input.targetType)) {
        return { ok: false, error: { code: 'convert-failed', message: `Conversion of ${id} blocked by parent constraints` } };
      }
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'convert-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Canonical convertNodeType — multi-target. Converts each given node's type
 * in-place, preserving all components. Returns failure if ANY conversion is
 * blocked by parent constraints (atomicity — partial conversion would leave
 * the document in a mixed state). Caller (e.g. context menu) gates eligibility
 * via the engine's `canConvertNodeType` predicate upstream.
 */
export async function convertNodeType(input: ConvertNodeTypeInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return doc.atomic('Convert type', () => _convertNodeType(input));
}
