import { filterToTopLevel } from '../scene/hierarchy';
import type { SceneGraphLike } from '../scene/SceneGraphLike';

/**
 * The layers an align or distribute moves: the selection without any layer
 * whose ancestor is also selected. A selected container carries its
 * descendants, so moving a descendant as well would move it twice.
 */
export function resolveAlignmentSet(
  graph: SceneGraphLike,
  ids: Iterable<string>,
): string[] {
  return filterToTopLevel(graph, ids);
}
