import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import type {
  DistributeSelectionInput,
  OperationResult,
} from '@repo/workspace/operations';
import { distributeNodes } from '@repo/engine/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { executeOperationAction } from '@/features/editor/core/workspace/workspaceOperationContext';

const LABELS = {
  horizontal: 'Distribute horizontal',
  vertical: 'Distribute vertical',
} as const;

/**
 * Internal logic for distributeSelection: pure work, no atomic boundary.
 * Use `distributeSelection` (without underscore) from external callers.
 */
export async function _distributeSelection(
  input: DistributeSelectionInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  try {
    const graph = context?.graph ?? requireGraph();
    const deltas = distributeNodes(graph, [...input.nodeIds], input.axis);
    if (deltas.size === 0) return { ok: true };
    graph.batchUpdate(() => {
      for (const [id, partial] of deltas)
        graph.updateComponent(id, 'transform', partial);
    });
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'distribute-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/**
 * Canonical distributeSelection: explicit typed input, OperationResult envelope.
 * Delegates to the engine `distributeNodes` primitive. No-op when `nodeIds.length < 3`.
 */
export async function distributeSelection(
  input: DistributeSelectionInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc)
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  return executeOperationAction(
    doc,
    LABELS[input.axis],
    () => _distributeSelection(input, context),
    context,
  );
}
