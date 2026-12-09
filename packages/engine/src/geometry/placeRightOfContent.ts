import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { getUnionWorldBounds } from './bounds';

/** Space between existing content and what is placed beside it, in world units. */
export const PLACE_RIGHT_GAP = 100;

/**
 * Where a new top-level element lands when nothing says where: right of the
 * page's content, aligned with its top; on an empty page, centred on the
 * origin (its top-left there when the size is unknown). `contentIds` are the
 * page roots that count as content (default: all of them).
 */
export function placeRightOfContent(
  graph: SceneGraphLike,
  size?: { width: number; height: number },
  contentIds: readonly string[] = graph.getRootIds(),
): {
  x: number;
  y: number;
} {
  const bounds = getUnionWorldBounds(graph, contentIds);
  if (!bounds)
    return size ? { x: -size.width / 2, y: -size.height / 2 } : { x: 0, y: 0 };
  return { x: bounds.x + bounds.width + PLACE_RIGHT_GAP, y: bounds.y };
}
