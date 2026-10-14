import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import type {
  RenameSelectionInput,
  OperationResult,
} from '@repo/workspace/operations';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';
import { getLayerTreeOrder } from '@/features/editor/core/utils/getLayerTreeOrder';

/**
 * Internal entry point for renameSelection. It plans canonical semantic writes
 * and commits the complete batch in one atomic action.
 * Use `renameSelection` (without underscore) from external callers.
 */
export async function _renameSelection(
  input: RenameSelectionInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  try {
    const graph = context?.graph ?? requireGraph();
    if (input.nodeIds.length === 0) return { ok: true };
    const ordered = getLayerTreeOrder(graph, [...input.nodeIds]);
    const hasPlaceholder = input.pattern.includes('%n');
    const intents = ordered.map((id, i) => {
      const name = hasPlaceholder
        ? input.pattern.replaceAll('%n', String(i + 1))
        : `${input.pattern} ${i + 1}`;
      return createSetPropertyIntent(
        { kind: 'node', nodeId: id },
        { kind: 'node-field', field: 'name' },
        name,
      );
    });
    await commitEditIntents(
      input.nodeIds.length > 1 ? 'Rename layers' : 'Rename layer',
      intents,
      graph,
      context?.doc,
      context?.captureSelection,
      false,
      context,
    );
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'rename-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/**
 * Canonical renameSelection — explicit typed input, OperationResult envelope.
 * Applies a DFS-ordered rename pattern (or auto-suffix) across the selection
 * in a single labeled atomic, so the whole rename collapses to one undo step.
 *
 * The single-node path is handled here too — when `nodeIds.length === 1`,
 * the pattern is still expanded with `%n` → `1` (or auto-suffixed `"Card 1"`).
 * Callers that need a literal single-node rename (no suffix, no `%n`
 * expansion) should use the canonical single-node semantic rename operation.
 */
export async function renameSelection(
  input: RenameSelectionInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  return _renameSelection(input, context);
}
