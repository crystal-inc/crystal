import type { BaseNode } from '../nodes/types';
import type { SceneGraph } from './SceneGraph';
import type { Bounds } from '../geometry/types';
import { hasComponent, isInertContainer, canAcceptChild } from '../nodes/guards';
import { overlapsFrame } from '../geometry/bounds';
import { createNode } from '../nodes/factory';
import { computeCombinedBounds } from '../geometry/transform';
import { getWorldTransform } from '../geometry/worldTransform';

/**
 * Returns the deepest frame whose bounds contain the given world-space point.
 * Traverses with accumulated parent offsets so nested frames work correctly.
 */
export function findFrameAtPoint(
  graph: SceneGraph,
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
      const children = n.components.children.childrenIds;
      for (let i = children.length - 1; i >= 0; i--) {
        const hit = search(children[i]!, nx, ny);
        if (hit) return hit;
      }
    }

    if (n.type !== 'frame') return null;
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
 * Returns the deepest frame that the dragged bounds overlap.
 */
export function findDropTargetFrame(
  graph: SceneGraph,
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
      const children = node.components.children.childrenIds;
      for (let i = children.length - 1; i >= 0; i--) {
        const result = search(children[i]!, worldX, worldY);
        if (result) return result;
      }
    }

    if (node.type !== 'frame') return null;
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

export function wrapInFrame(graph: SceneGraph, nodeIds: string[]): BaseNode {
  const bounds = computeCombinedBounds(graph, new Set(nodeIds));

  const wrapper = createNode('frame', {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
  }, {
    fills: { fills: [] },
  });

  const firstNode = graph.getNode(nodeIds[0]!);
  const parentId = firstNode?.parentId ?? null;
  graph.addNode(wrapper, parentId);

  for (const id of nodeIds) {
    const world = getWorldTransform(graph, id);
    graph.moveNode(id, wrapper.id);
    const node = graph.getNode(id);
    if (node) {
      graph.updateComponent(id, 'transform', {
        x: world.x - bounds.x,
        y: world.y - bounds.y,
      });
    }
  }

  return graph.getNode(wrapper.id)!;
}
