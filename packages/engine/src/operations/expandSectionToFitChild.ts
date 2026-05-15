import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { getNodeWorldBounds } from '../geometry/bounds';
import { computeCombinedBounds } from '../geometry/transform';
import { getParentWorldOffset } from '../geometry/worldTransform';

/**
 * Grows the section's bounding box to fit a child whose bounds extend
 * outside. Never shrinks. Child positions are preserved by shifting them
 * inversely when the section's origin moves outward.
 */
export function expandSectionToFitChild(
  graph: SceneGraphLike,
  sectionId: string,
  childId: string,
): void {
  const section = graph.getNode(sectionId);
  const child = graph.getNode(childId);
  if (!section || !child) return;

  const sectionBounds = getNodeWorldBounds(graph, sectionId);
  const combined = computeCombinedBounds(graph, new Set([sectionId, childId]));

  // No-shrink: take the union of the current section bounds with the
  // combined (section + child) bounds.
  const newX = Math.min(sectionBounds.x, combined.x);
  const newY = Math.min(sectionBounds.y, combined.y);
  const newRight = Math.max(sectionBounds.x + sectionBounds.width, combined.x + combined.width);
  const newBottom = Math.max(sectionBounds.y + sectionBounds.height, combined.y + combined.height);
  const newWidth = newRight - newX;
  const newHeight = newBottom - newY;

  if (
    newX === sectionBounds.x &&
    newY === sectionBounds.y &&
    newWidth === sectionBounds.width &&
    newHeight === sectionBounds.height
  ) {
    return;
  }

  // Section transform is in parent-local space.
  const parentOffset = getParentWorldOffset(graph, section.parentId);
  const newLocalX = newX - parentOffset.x;
  const newLocalY = newY - parentOffset.y;

  graph.batchUpdate(() => {
    graph.updateComponent(sectionId, 'transform', {
      x: newLocalX,
      y: newLocalY,
      width: newWidth,
      height: newHeight,
    });

    // Preserve child absolute positions by undoing the section origin shift.
    const deltaX = newX - sectionBounds.x;
    const deltaY = newY - sectionBounds.y;
    if (deltaX !== 0 || deltaY !== 0) {
      for (const id of graph.getChildIds(sectionId)) {
        const c = graph.getNode(id);
        if (!c) continue;
        graph.updateComponent(id, 'transform', {
          x: c.components.transform.x - deltaX,
          y: c.components.transform.y - deltaY,
        });
      }
    }
  });
}
