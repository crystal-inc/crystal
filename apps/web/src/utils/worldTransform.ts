import type { SceneNode } from '@/types/nodes';
import type { Point } from '@/types/geometry';

export interface WorldTransform extends Point {
  rotation: number;
}

export function getWorldTransform(
  nodes: Map<string, SceneNode>,
  id: string,
): WorldTransform {
  let x = 0;
  let y = 0;
  let rotation = 0;
  let current = nodes.get(id);

  while (current) {
    x += current.x;
    y += current.y;
    rotation += current.rotation;

    if (current.parentId) {
      current = nodes.get(current.parentId);
    } else {
      break;
    }
  }

  return { x, y, rotation };
}
