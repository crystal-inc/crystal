import type { Bounds } from '@repo/engine/geometry';
import { getNodeRotatedVisualBounds } from '@repo/engine/geometry';
import type { SceneGraph } from '@repo/engine/scene';

/**
 * Product-compatible world visual AABB for one raster export. A clipped
 * (`contentsOnly`) export uses only the root's painted bounds; an unclipped
 * export includes every descendant's painted bounds in depth-first scene order.
 */
export function getSceneExportBounds(
  graph: SceneGraph,
  rootId: string,
  contentsOnly: boolean,
): Bounds | null {
  const root = graph.getNode(rootId);
  if (!root) return null;
  const ids = contentsOnly
    ? [rootId]
    : [rootId, ...graph.getDescendants(rootId).map(({ id }) => id)];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const id of ids) {
    const bounds = getNodeRotatedVisualBounds(graph, id);
    minX = Math.min(minX, bounds.x);
    minY = Math.min(minY, bounds.y);
    maxX = Math.max(maxX, bounds.x + bounds.width);
    maxY = Math.max(maxY, bounds.y + bounds.height);
  }
  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  };
}
