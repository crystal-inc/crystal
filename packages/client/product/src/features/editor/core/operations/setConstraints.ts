import type { OperationResult } from '@repo/workspace/operations';
import type { ConstraintsComponent } from '@repo/engine/nodes';
import { getNodeConstraints } from '@repo/engine/layout';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

export interface SetConstraintsInput {
  nodeIds: readonly string[];
  /** A partial patch: the untouched axis keeps its current value. */
  patch: Partial<ConstraintsComponent>;
}

/**
 * Internal logic for setConstraints: pure work, no atomic boundary. Merges the
 * patch onto each node's CURRENT constraints (an absent component defaults to
 * `min/min`), so a single-axis write never clobbers the other axis.
 * Use `setConstraints` (without underscore) from external callers.
 */
export function _setConstraints(input: SetConstraintsInput): OperationResult {
  const graph = requireGraph();
  graph.batchUpdate(() => {
    for (const id of input.nodeIds) {
      const node = graph.getNode(id);
      if (!node) continue;
      const current = getNodeConstraints(node);
      graph.updateComponent(id, 'constraints', { ...current, ...input.patch });
    }
  });
  return { ok: true };
}

/**
 * Canonical constraints write: sets/merges the per-axis pin/scale behaviour on
 * every listed node. A component write (not a `@repo/workspace/operations`
 * `Operation` union member); follows the `updateComponent`-family pattern.
 * Wrapped in one labeled workspace action so a multi-node write is a single undo entry.
 */
export async function setConstraints(
  input: SetConstraintsInput,
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return runWorkspaceAction(doc, 'Set constraints', () =>
    _setConstraints(input),
  );
}
