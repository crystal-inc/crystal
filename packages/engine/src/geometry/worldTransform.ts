import type { SceneGraphLike } from "../scene/SceneGraphLike";
import type { WorldTransform } from './types';

export function getWorldTransform(
  graph: SceneGraphLike,
  id: string,
): WorldTransform {
  let x = 0;
  let y = 0;
  let rotation = 0;
  let current = graph.getNode(id);

  while (current) {
    x += current.components.transform.x;
    y += current.components.transform.y;
    rotation += current.components.transform.rotation;

    if (current.parentId) {
      current = graph.getNode(current.parentId);
    } else {
      break;
    }
  }

  return { x, y, rotation, scaleX: 1, scaleY: 1 };
}

export function getParentWorldOffset(
  graph: SceneGraphLike,
  parentId: string | null,
): { x: number; y: number } {
  if (!parentId) return { x: 0, y: 0 };
  const wt = getWorldTransform(graph, parentId);
  return { x: wt.x, y: wt.y };
}
