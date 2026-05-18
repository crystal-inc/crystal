import type { ConvertNodeTypeInput, OperationResult } from '@repo/workspace/surface';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { convertNodeType as engineConvertNodeType, canConvertNodeType as engineCanConvertNodeType } from '@repo/engine/operations';

/**
 * Converts a node's type in-place, preserving all components. Delegates to the
 * engine primitive; returns false (not-allowed) when parent constraints block it.
 */
export async function convertNodeType(input: ConvertNodeTypeInput): Promise<OperationResult> {
  try {
    const graph = requireGraph();
    const success = engineConvertNodeType(graph, input.nodeId, input.targetType);
    if (!success) {
      return { ok: false, error: { code: 'convert-failed', message: 'Conversion blocked by parent constraints' } };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'convert-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Returns whether a node can be converted to the target type given its current
 * parent constraints. Pure read — no mutations.
 */
export async function canConvertNodeType(
  input: ConvertNodeTypeInput,
): Promise<OperationResult<{ allowed: boolean; reason?: string }>> {
  try {
    const graph = requireGraph();
    const allowed = engineCanConvertNodeType(graph, input.nodeId, input.targetType);
    return { ok: true, data: { allowed, reason: allowed ? undefined : 'Blocked by parent constraints' } };
  } catch (e) {
    return { ok: false, error: { code: 'convert-check-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}
