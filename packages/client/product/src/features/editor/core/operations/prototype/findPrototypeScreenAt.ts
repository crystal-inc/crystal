import { getNodeWorldCornerBounds, type Point } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import { listPrototypeScreens } from './prototypeScreens';

/**
 * The topmost screen whose box holds a world point, other than `excludeId`. A
 * hidden screen is not there to be pointed at, as in the canvas's own hit test.
 */
export function findPrototypeScreenAt(
  graph: SceneGraphLike,
  world: Point,
  excludeId: string,
): string | null {
  const hit = listPrototypeScreens(graph).findLast(({ id }) => {
    if (id === excludeId) return false;
    if (!graph.getNode(id)!.components.appearance.visible) return false;
    const box = getNodeWorldCornerBounds(graph, id);
    return (
      box !== null &&
      world.x >= box.x &&
      world.x <= box.x + box.width &&
      world.y >= box.y &&
      world.y <= box.y + box.height
    );
  });
  return hit?.id ?? null;
}
