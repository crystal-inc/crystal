import { duplicateNodes } from '@repo/engine/operations';
import { maybeAbsorbAfterPlace } from '@repo/engine/operations';
import type { EngineContext } from '../../../core/EnginePlugin';

/**
 * Duplicate multiple nodes for multi-selection alt+drag.
 * Each node is duplicated via `engine.duplicateNodes` (variant → instance,
 * regular → deep clone). After all duplications, the NEW copies are
 * selected together so `MultiSelectDrag` picks them up.
 *
 * Returns the new ID corresponding to `primaryId`, or null if nothing
 * was duplicated.
 */
export function duplicateAllForDrag(
  context: EngineContext,
  nodeIds: string[],
  primaryId: string,
): string | null {
  const graph = context.state.getGraph();
  const newIds = duplicateNodes(graph, nodeIds);

  if (newIds.length === 0) return null;

  for (const id of newIds) {
    maybeAbsorbAfterPlace(graph, id);
  }

  // Select all new copies — overrides any intermediate selection
  // set by individual duplication calls.
  context.state.select(newIds);

  const primaryIndex = nodeIds.indexOf(primaryId);
  return primaryIndex >= 0 && primaryIndex < newIds.length ? newIds[primaryIndex]! : (newIds[0] ?? null);
}
