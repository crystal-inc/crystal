import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { getNodeWorldBounds } from '../geometry/bounds';
import { canAcceptChildInGraph, getParentingConfig } from '../nodes/typeConfig/accessors';
import { moveNodePreservingWorldPosition } from './moveNode';

/**
 * Absorb sibling nodes whose center falls inside the section's bounds.
 * Absorbed nodes keep their absolute world positions. Skips siblings
 * rejected by canAcceptChild.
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

    const sb = getNodeWorldBounds(graph, siblingId);
    const cx = sb.x + sb.width / 2;
    const cy = sb.y + sb.height / 2;

    const inside =
      cx >= sectionBounds.x && cx <= sectionBounds.x + sectionBounds.width &&
      cy >= sectionBounds.y && cy <= sectionBounds.y + sectionBounds.height;
    if (!inside) continue;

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
 * in via `parenting.absorbsSiblingsOnMove`. Call only from MOVE paths
 * (canvas drag-end, layer-panel reparent). Do NOT call from creation,
 * paste, duplicate, or programmatic insertNode paths.
 */
export function maybeAbsorbAfterPlace(graph: SceneGraphLike, nodeId: string): void {
  const node = graph.getNode(nodeId);
  if (!node) return;
  if (!getParentingConfig(node).absorbsSiblingsOnMove) return;
  absorbOverlappingNodes(graph, nodeId);
}
