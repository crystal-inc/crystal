import { getUnionWorldBounds } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';

export const PLACE_RIGHT_GAP = 100;

/**
 * Where new top-level content goes so it never covers what is already on the
 * page. On an empty page content of a known `size` is centred on the origin,
 * where a new canvas looks first; without a size it starts at the origin.
 */
export function placeRightOfContent(
  graph: SceneGraphLike,
  size?: { width: number; height: number },
): {
  x: number;
  y: number;
} {
  const bounds = getUnionWorldBounds(graph, graph.getRootIds());
  if (!bounds)
    return size ? { x: -size.width / 2, y: -size.height / 2 } : { x: 0, y: 0 };
  return { x: bounds.x + bounds.width + PLACE_RIGHT_GAP, y: bounds.y };
}
