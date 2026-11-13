import type { CommentAnchor } from '@repo/workspace';
import { hasComponent } from '@repo/engine/nodes';
import { hitTest, type SceneGraphLike } from '@repo/engine/scene';
import { getWorldTransform, type Point } from '@repo/engine/geometry';

/**
 * Where a comment placed at `world` on page `pageId` is pinned: to the topmost
 * element under the point, with the point's offset from that element's
 * origin, or to the page point itself when nothing is there.
 *
 * A layer inside a component instance is pinned to the instance: the layers
 * an instance renders have no id of their own in the graph.
 */
export function anchorAt(
  graph: SceneGraphLike,
  pageId: string,
  world: Point,
): CommentAnchor {
  const hit = hitTest(graph, world);
  const nodeId = hit === null ? null : outermostInstanceOrSelf(graph, hit);
  if (nodeId === null) return { kind: 'point', pageId, x: world.x, y: world.y };
  const origin = getWorldTransform(graph, nodeId);
  return {
    kind: 'node',
    pageId,
    nodeId,
    offsetX: world.x - origin.x,
    offsetY: world.y - origin.y,
    fallbackX: world.x,
    fallbackY: world.y,
  };
}

/**
 * The world point a thread's pin sits on: its node's origin plus the offset,
 * so the pin follows the node, or — once the node is gone — where it was
 * placed, reported as `detached`.
 */
export function anchorWorldPoint(
  graph: SceneGraphLike,
  anchor: CommentAnchor,
): { point: Point; detached: boolean } {
  if (anchor.kind === 'point')
    return { point: { x: anchor.x, y: anchor.y }, detached: false };
  if (!graph.getNode(anchor.nodeId))
    return {
      point: { x: anchor.fallbackX, y: anchor.fallbackY },
      detached: true,
    };
  const origin = getWorldTransform(graph, anchor.nodeId);
  return {
    point: { x: origin.x + anchor.offsetX, y: origin.y + anchor.offsetY },
    detached: false,
  };
}

function outermostInstanceOrSelf(graph: SceneGraphLike, id: string): string {
  let result = id;
  let current = graph.getNode(id);
  while (current) {
    if (hasComponent(current, 'instance')) result = current.id;
    current =
      current.parentId === null ? undefined : graph.getNode(current.parentId);
  }
  return result;
}
