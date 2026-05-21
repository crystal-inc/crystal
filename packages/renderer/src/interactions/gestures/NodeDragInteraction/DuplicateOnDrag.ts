import { duplicateNodes } from '@repo/engine/operations';
import { maybeAbsorbAfterPlace } from '@repo/engine/operations';
import type { EngineContext } from '../../../core/EnginePlugin';

/**
 * Duplicate multiple nodes for multi-selection alt+drag.
 * Each node is duplicated via `engine.duplicateNodes` (variant → instance,
 * regular → deep clone).
 *
 * Synchronous on purpose: the caller (NodeDragInteraction.onPointerMove)
 * needs the primary copy's id back in the same JS task to swap the drag
 * target. `state.commit(label, fn)` is async (queued via doc.atomic), so
 * wrapping here would defer the mutations and starve the caller.
 * Mutations go directly through the graph; they're picked up by Yjs's
 * default undo origin as an unlabeled entry.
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

  context.state.select(newIds);

  const primaryIndex = nodeIds.indexOf(primaryId);
  return primaryIndex >= 0 && primaryIndex < newIds.length ? newIds[primaryIndex]! : (newIds[0] ?? null);
}
