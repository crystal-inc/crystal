import { duplicateNodes } from '@repo/engine/operations';
import { maybeAbsorbAfterPlace } from '@repo/engine/operations';
import type { EngineContext } from '../../../core/EnginePlugin';

/**
 * Duplicate multiple nodes for multi-selection alt+drag.
 * Each node is duplicated via `engine.duplicateNodes` (variant → instance,
 * regular → deep clone). The graph mutations run inside a labeled atomic
 * commit so the duplication shows up as one "Duplicate" entry on the undo
 * stack (independent of the drag's own pointerup commit). Selection update
 * is outside the commit — selection is per-user transient state, not part
 * of the undoable document mutation.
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
  let newIds: readonly string[] = [];

  // commit() is async but its fn runs synchronously — newIds is populated
  // before this call returns. Fire-and-forget the Promise; mutations are
  // already applied to the graph by then.
  void context.state.commit('Duplicate', () => {
    newIds = duplicateNodes(graph, nodeIds);
    for (const id of newIds) maybeAbsorbAfterPlace(graph, id);
  });

  if (newIds.length === 0) return null;

  context.state.select([...newIds]);

  const primaryIndex = nodeIds.indexOf(primaryId);
  return primaryIndex >= 0 && primaryIndex < newIds.length ? newIds[primaryIndex]! : (newIds[0] ?? null);
}
