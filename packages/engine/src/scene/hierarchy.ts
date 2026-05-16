import type { SceneGraphLike } from "./SceneGraphLike";
import type { Bounds } from '../geometry/types';
import { hasComponent } from '../nodes/guards';
import { canAcceptChild, getParentingConfig, isInertContainer } from '../nodes/typeConfig';
import { overlapsFrame } from '../geometry/bounds';

/**
 * Returns the deepest frame whose bounds contain the given world-space point.
 * Traverses with accumulated parent offsets so nested frames work correctly.
 */
export function findFrameAtPoint(
  graph: SceneGraphLike,
  worldX: number,
  worldY: number,
): string | null {
  const rootIds = graph.getRootIds();

  const search = (
    id: string,
    offsetX: number,
    offsetY: number,
  ): string | null => {
    const n = graph.getNode(id);
    if (!n || !n.components.appearance.visible) return null;

    const t = n.components.transform;
    const nx = offsetX + t.x;
    const ny = offsetY + t.y;

    if (hasComponent(n, 'children')) {
      const children = graph.getChildIds(id);
      for (let i = children.length - 1; i >= 0; i--) {
        const hit = search(children[i]!, nx, ny);
        if (hit) return hit;
      }
    }

    if (!getParentingConfig(n).acceptsChildren) return null;
    if (isInertContainer(n)) return null;
    if (
      worldX >= nx &&
      worldX <= nx + t.width &&
      worldY >= ny &&
      worldY <= ny + t.height
    )
      return id;
    return null;
  };

  for (let i = rootIds.length - 1; i >= 0; i--) {
    const hit = search(rootIds[i]!, 0, 0);
    if (hit) return hit;
  }
  return null;
}

/**
 * Returns the deepest container that the dragged bounds overlap.
 */
export function findDropTargetContainer(
  graph: SceneGraphLike,
  draggedBounds: Bounds,
  excludeIds: Set<string>,
  overlapThreshold: number,
  isEscapeLocked?: (nodeId: string, frameId: string) => boolean,
  lockedNodeId?: string,
): string | null {
  if (draggedBounds.width * draggedBounds.height <= 0) return null;
  const rootIds = graph.getRootIds();

  const search = (
    id: string,
    parentWorldX: number,
    parentWorldY: number,
  ): string | null => {
    const node = graph.getNode(id);
    if (!node || !node.components.appearance.visible || excludeIds.has(id))
      return null;
    if (lockedNodeId && isEscapeLocked?.(lockedNodeId, id)) return null;

    const t = node.components.transform;
    const worldX = parentWorldX + t.x;
    const worldY = parentWorldY + t.y;

    if (hasComponent(node, 'children')) {
      const children = graph.getChildIds(id);
      for (let i = children.length - 1; i >= 0; i--) {
        const result = search(children[i]!, worldX, worldY);
        if (result) return result;
      }
    }

    if (!getParentingConfig(node).acceptsChildren) return null;
    // Check if this frame can accept the dragged node
    if (lockedNodeId) {
      const draggedNode = graph.getNode(lockedNodeId);
      if (draggedNode) {
        if (!canAcceptChild(
          node,
          draggedNode,
          () => graph.getAncestors(id),
          (nid) => graph.getDescendants(nid),
        )) return null;
      }
    }
    return overlapsFrame(
      draggedBounds,
      { x: worldX, y: worldY, width: t.width, height: t.height },
      overlapThreshold,
    )
      ? id
      : null;
  };

  for (let i = rootIds.length - 1; i >= 0; i--) {
    const result = search(rootIds[i]!, 0, 0);
    if (result) return result;
  }
  return null;
}
