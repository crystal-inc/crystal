import type { OperationResult } from '@repo/workspace/operations';
import type { LayoutGrid } from '@repo/engine/nodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

export interface SetLayoutGridsInput {
  nodeId: string;
  /** The WHOLE layout-grid overlay array — a whole-blob replace, matching the
   *  engine's `layoutGrids` component write. Callers merge (add / remove / update
   *  a grid) onto the current array, then hand the full result here. */
  grids: LayoutGrid[];
}

/**
 * Internal logic for setLayoutGrids — pure work, no atomic boundary. Replaces the
 * node's whole `layoutGrids` component (`{ grids }`); an empty array clears the
 * overlay to none. Use `setLayoutGrids` (without underscore) from external callers.
 */
export function _setLayoutGrids(input: SetLayoutGridsInput): OperationResult {
  const graph = requireGraph();
  const node = graph.getNode(input.nodeId);
  if (!node) {
    return {
      ok: false,
      error: { code: 'no-node', message: `Node ${input.nodeId} not found` },
    };
  }
  graph.updateComponent(input.nodeId, 'layoutGrids', { grids: input.grids });
  return { ok: true };
}

/**
 * Canonical layout-grid write — sets the whole column/row/uniform-grid overlay on
 * one frame. A component write (not a `@repo/workspace/operations` `Operation`
 * union member); follows the `setConstraints`/`updateComponent`-family pattern.
 * Wrapped in one labeled workspace action so an add/remove/edit is a single undo entry.
 */
export async function setLayoutGrids(
  input: SetLayoutGridsInput,
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return runWorkspaceAction(doc, 'Set layout grids', () =>
    _setLayoutGrids(input),
  );
}
