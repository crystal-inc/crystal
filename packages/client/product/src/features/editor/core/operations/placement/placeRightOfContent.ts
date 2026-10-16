import { getUnionWorldBounds } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';

export const PLACE_RIGHT_GAP = 100;

/** Where new top-level content goes so it never covers what is already on the page. */
export function placeRightOfContent(graph: SceneGraphLike): {
  x: number;
  y: number;
} {
  const bounds = getUnionWorldBounds(graph, graph.getRootIds());
  if (!bounds) return { x: 0, y: 0 };
  return { x: bounds.x + bounds.width + PLACE_RIGHT_GAP, y: bounds.y };
}
