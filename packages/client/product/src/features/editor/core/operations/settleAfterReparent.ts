import {
  absorbAfterPlacing,
  pruneEmptyAncestors,
} from '@repo/engine/operations';
import type { SceneGraph } from '@repo/engine/scene';
import {
  materializeSceneGeometry,
  type SceneGeometryProjection,
} from '@repo/renderer';

/**
 * The follow-ups every position-preserving reparent owes the document, run
 * after the nodes have moved and inside the caller's workspace action so they
 * are one undo step with it:
 *
 *  1. sections placed in a new slot absorb the siblings they now overlap,
 *     excluding nodes moved with them,
 *  2. a departed parent that cannot exist empty (a group) is pruned, cascading up,
 *  3. the geometry of both ancestor chains settles (auto layout, hug sizing).
 *
 * `oldParentIds` are the moved nodes' parents BEFORE the move.
 */
export function settleAfterReparent(
  graph: SceneGraph,
  input: {
    readonly movedIds: readonly string[];
    readonly oldParentIds: Iterable<string | null>;
    readonly targetParentId: string | null;
    readonly absorbSections?: boolean;
  },
  projection?: SceneGeometryProjection,
): void {
  const departed = new Set(input.oldParentIds);
  departed.delete(input.targetParentId);
  // Read the ancestor chains before pruning can delete a link in them.
  const affectedIds = new Set<string>(input.movedIds);
  for (const start of [...departed, input.targetParentId]) {
    let currentId = start;
    while (currentId !== null) {
      affectedIds.add(currentId);
      currentId = graph.getNode(currentId)?.parentId ?? null;
    }
  }
  if (input.absorbSections !== false) absorbAfterPlacing(graph, input.movedIds);
  for (const parentId of departed) pruneEmptyAncestors(graph, parentId);
  materializeSceneGeometry(
    graph,
    [...affectedIds].filter((id) => graph.getNode(id) !== undefined),
    projection,
  );
}
