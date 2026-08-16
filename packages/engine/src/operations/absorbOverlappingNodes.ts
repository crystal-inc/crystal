import type { SceneGraphLike } from '../scene/SceneGraphLike';
import {
  getNodeWorldBounds,
  overlapsFrame,
  DROP_OVERLAP_THRESHOLD,
} from '../geometry/bounds';
import {
  canAcceptChildInGraph,
  getParentingConfig,
} from '../nodes/typeConfig/accessors';
import { localPositionUnderParent } from '../geometry';
import { devTrace, devTraceObjectId } from '@repo/shared';
import {
  applyPreparedSiblingReparent,
  type PreparedSiblingReparent,
} from './reparentSiblings';

/**
 * Prepare sibling nodes that overlap the absorber's bounds by at least
 * `DROP_OVERLAP_THRESHOLD`. Uses the same geometric predicate
 * (`overlapsFrame`) as the frame drag-target detector — the criterion for
 * "this element fits in this container" is uniform across gestures. Returns
 * final local transforms without mutating the graph, so callers may plan from
 * a preview graph and apply inside a later atomic transaction.
 *
 * Absorbed nodes keep their absolute world positions. Siblings rejected by
 * `canAcceptChild` (e.g., slice which is rootOnly) are skipped.
 */
export function prepareSiblingAbsorption(
  graph: SceneGraphLike,
  absorberId: string,
): PreparedSiblingReparent | null {
  const absorber = graph.getNode(absorberId);
  if (!absorber) return null;
  if (!getParentingConfig(absorber).absorbsSiblingsOnPlace) return null;

  const absorberBounds = getNodeWorldBounds(graph, absorberId);
  if (absorberBounds.width <= 0 || absorberBounds.height <= 0) return null;
  const siblingIds = [...graph.getChildIds(absorber.parentId)];

  const children: PreparedSiblingReparent['children'][number][] = [];

  for (const siblingId of siblingIds) {
    if (siblingId === absorberId) continue;
    const sibling = graph.getNode(siblingId);
    if (!sibling) continue;

    const siblingBounds = getNodeWorldBounds(graph, siblingId);
    if (!overlapsFrame(siblingBounds, absorberBounds, DROP_OVERLAP_THRESHOLD))
      continue;

    // Skip siblings larger than the container in either dimension. Absorb fires
    // when the container is placed (not the child) — dropping an absorber onto
    // a bigger sibling is "I placed it over/under" not "I dropped it into".
    if (
      siblingBounds.width > absorberBounds.width ||
      siblingBounds.height > absorberBounds.height
    )
      continue;

    if (!canAcceptChildInGraph(graph, absorber, sibling)) continue;
    // Resolved against the absorber's own axes, NOT as a difference of world
    // positions: the sibling becomes a child of the absorber, so its stored
    // position is measured along the absorber's axes. Under a rotated ancestor
    // the two differ by that rotation, which would jump the absorbed node.
    const local = localPositionUnderParent(graph, siblingId, absorberId);
    children.push({
      id: siblingId,
      localX: local.x,
      localY: local.y,
    });
  }

  return children.length > 0 ? { targetParentId: absorberId, children } : null;
}

export function absorbOverlappingNodes(
  graph: SceneGraphLike,
  absorberId: string,
): void {
  const prepared = prepareSiblingAbsorption(graph, absorberId);
  if (prepared) applyPreparedSiblingReparent(graph, prepared);
}

/**
 * Conditionally runs `absorbOverlappingNodes` if the node's type config opts
 * in via `parenting.absorbsSiblingsOnPlace`. Call after any placement —
 * creation (draw, paste, duplicate, programmatic insert), move (canvas
 * drag-end, layer-panel reparent). The helper is a no-op for nodes whose
 * type doesn't opt in (currently: everything except section).
 */
export function maybeAbsorbAfterPlace(
  graph: SceneGraphLike,
  nodeId: string,
): void {
  const node = graph.getNode(nodeId);
  if (!node) {
    devTrace('absorb.skipped-missing-node', () => ({
      graph: devTraceObjectId(graph as object, 'graph-capability'),
      nodeId,
    }));
    return;
  }
  const absorbs = getParentingConfig(node).absorbsSiblingsOnPlace;
  devTrace('absorb.evaluated', () => ({
    graph: devTraceObjectId(graph as object, 'graph-capability'),
    nodeId,
    type: node.type,
    parentId: node.parentId,
    absorbs,
  }));
  if (!absorbs) return;
  absorbOverlappingNodes(graph, nodeId);
  devTrace('absorb.completed', () => ({
    nodeId,
    exists: graph.getNode(nodeId) !== undefined,
    parentId: graph.getNode(nodeId)?.parentId ?? null,
  }));
}
