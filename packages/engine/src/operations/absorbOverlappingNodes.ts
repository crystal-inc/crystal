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
import { moveNodePreservingWorldPosition } from './moveNode';
import { devTrace, devTraceObjectId } from '@repo/shared';

/**
 * Absorb sibling nodes that overlap the section's bounds by at least
 * `DROP_OVERLAP_THRESHOLD`. Uses the same geometric predicate
 * (`overlapsFrame`) as the frame drag-target detector — the criterion for
 * "this element fits in this container" is uniform across gestures, only
 * the direction differs (drag-into-frame vs section-sweeps-over-siblings).
 *
 * Absorbed nodes keep their absolute world positions. Siblings rejected by
 * `canAcceptChild` (e.g., slice which is rootOnly) are skipped.
 */
export function absorbOverlappingNodes(
  graph: SceneGraphLike,
  sectionId: string,
): void {
  const section = graph.getNode(sectionId);
  if (!section) return;

  const sectionBounds = getNodeWorldBounds(graph, sectionId);
  if (sectionBounds.width <= 0 || sectionBounds.height <= 0) return;
  const siblingIds = [...graph.getChildIds(section.parentId)];

  const toAbsorb: string[] = [];

  for (const siblingId of siblingIds) {
    if (siblingId === sectionId) continue;
    const sibling = graph.getNode(siblingId);
    if (!sibling) continue;

    const siblingBounds = getNodeWorldBounds(graph, siblingId);
    if (!overlapsFrame(siblingBounds, sectionBounds, DROP_OVERLAP_THRESHOLD))
      continue;

    // Skip siblings larger than the container in either dimension. Absorb fires
    // when the container is placed (not the child) — dropping a section onto a
    // bigger rectangle is "I placed it over/under" not "I dropped it into".
    if (
      siblingBounds.width > sectionBounds.width ||
      siblingBounds.height > sectionBounds.height
    )
      continue;

    if (!canAcceptChildInGraph(graph, section, sibling)) continue;
    toAbsorb.push(siblingId);
  }

  if (toAbsorb.length === 0) return;

  graph.batchUpdate(() => {
    for (const siblingId of toAbsorb) {
      moveNodePreservingWorldPosition(graph, siblingId, sectionId);
    }
  });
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
