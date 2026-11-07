import type {
  ConvertNodeTypeInput,
  OperationResult,
} from '@repo/workspace/operations';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { executeOperationAction } from '@/features/editor/core/workspace/workspaceOperationContext';
import {
  convertNodeType as engineConvertNodeType,
  canConvertNodeType,
} from '@repo/engine/operations';

/**
 * Internal logic for convertNodeType — pure work, no atomic boundary.
 * Use `convertNodeType` (without underscore) from external callers.
 */
async function _convertNodeType(
  input: ConvertNodeTypeInput,
  graph?: SceneGraphLike,
): Promise<OperationResult> {
  try {
    graph ??= requireGraph();
    // Atomicity: pre-validate every id before mutating. Surface ops return
    // OperationResult rather than throw, so a mid-loop `return { ok: false }`
    // would NOT trigger the atomic's rollback — `attachAtomic` would see a
    // resolved promise and commit the partial state. Validate-then-mutate
    // makes "all-pass-or-no-mutate" hold without relying on rollback.
    for (const id of input.nodeIds) {
      if (!canConvertNodeType(graph, id, input.targetType)) {
        return {
          ok: false,
          error: {
            code: 'convert-failed',
            message: `Conversion of ${id} blocked by parent constraints`,
          },
        };
      }
    }
    for (const id of input.nodeIds) {
      engineConvertNodeType(graph, id, input.targetType);
    }
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'convert-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/**
 * Canonical convertNodeType — multi-target. Converts each given node's type
 * in-place, preserving all components. Returns failure if ANY conversion is
 * blocked by parent constraints (atomicity — partial conversion would leave
 * the document in a mixed state). Caller (e.g. context menu) gates eligibility
 * via the engine's `canConvertNodeType` predicate upstream.
 */
export async function convertNodeType(
  input: ConvertNodeTypeInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return executeOperationAction(
    doc,
    'Convert type',
    () => _convertNodeType(input, context?.graph),
    context,
  );
}
