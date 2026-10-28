import { getNodeRotatedVisualBounds, type Bounds } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';

/** Conservative broad-phase envelope for cursor insertion. The visual AABB
 * encloses the exact affine box; the translation envelope keeps existing index
 * entries conservative. The insertion query decides the exact affine hit. */
export function insertionIndexBounds(
  graph: SceneGraphLike,
  id: string,
): Bounds {
  const node = graph.getNode(id);
  if (!node) return { x: 0, y: 0, width: 0, height: 0 };
  let worldX = node.components.transform.x;
  let worldY = node.components.transform.y;
  for (const ancestor of graph.getAncestors(id)) {
    worldX += ancestor.components.transform.x;
    worldY += ancestor.components.transform.y;
  }
  const { width, height } = node.components.transform;
  const visual = getNodeRotatedVisualBounds(graph, id);
  const x = Math.min(worldX, visual.x);
  const y = Math.min(worldY, visual.y);
  return {
    x,
    y,
    width: Math.max(worldX + width, visual.x + visual.width) - x,
    height: Math.max(worldY + height, visual.y + visual.height) - y,
  };
}
