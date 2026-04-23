import type { SceneGraphLike } from "./SceneGraphLike";
import type { Point, Bounds } from '../geometry/types';
import { hasComponent, isInertContainer } from '../nodes/guards';

/**
 * Depth-first hit test. Returns the deepest visible node at the given point.
 * Locked nodes ARE hit-testable (preserving existing behavior).
 */
export function hitTest(
  graph: SceneGraphLike,
  worldPoint: Point,
  getWorldBounds: (id: string) => Bounds,
): string | null {
  const rootIds = graph.getRootIds();

  for (let i = rootIds.length - 1; i >= 0; i--) {
    const hit = hitTestNode(graph, rootIds[i]!, worldPoint, getWorldBounds);
    if (hit) return hit;
  }
  return null;
}

function hitTestNode(
  graph: SceneGraphLike,
  id: string,
  worldPoint: Point,
  getWorldBounds: (id: string) => Bounds,
): string | null {
  const node = graph.getNode(id);
  if (!node || !node.components.appearance.visible) return null;

  // Check children first (depth-first, reverse order = top-most first)
  if (hasComponent(node, 'children')) {
    const children = node.components.children.childrenIds;
    for (let i = children.length - 1; i >= 0; i--) {
      const hit = hitTestNode(graph, children[i]!, worldPoint, getWorldBounds);
      if (hit) return hit;
    }
  }

  // Inert containers (ComponentSet) are not directly selectable on canvas
  if (isInertContainer(node)) return null;

  // Check self
  const bounds = getWorldBounds(id);
  const { x, y } = worldPoint;
  if (
    x >= bounds.x &&
    x <= bounds.x + bounds.width &&
    y >= bounds.y &&
    y <= bounds.y + bounds.height
  ) {
    return id;
  }

  return null;
}
