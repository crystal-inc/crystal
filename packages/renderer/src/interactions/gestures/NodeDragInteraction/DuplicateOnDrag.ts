import { duplicateNodes } from '@repo/engine/operations';
import { maybeAbsorbAfterPlace } from '@repo/engine/operations';
import type { SharedEngineContext } from '../../../core/EnginePlugin';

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
  context: SharedEngineContext,
  nodeIds: string[],
  primaryId: string,
): string | null {
  const graph = context.state.getGraph();
  // Returned slots are index-aligned with `nodeIds`; missing sources slot
  // as null. This lets us read the primary's new id by position even when
  // some inputs were skipped.
  const newIds = duplicateNodes(graph, nodeIds);
  const successful = newIds.filter((id): id is string => id !== null);
  if (successful.length === 0) return null;

  for (const id of successful) {
    maybeAbsorbAfterPlace(graph, id);
  }

  context.state.select(successful);

  const primaryIndex = nodeIds.indexOf(primaryId);
  const primaryNewId = primaryIndex >= 0 ? newIds[primaryIndex] : null;
  return primaryNewId ?? successful[0] ?? null;
}
