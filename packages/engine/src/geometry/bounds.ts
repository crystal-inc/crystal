import type { Bounds } from './types';
import type { SceneGraphLike } from "../scene/SceneGraphLike";
import { getWorldTransform } from './worldTransform';

export function overlapsFrame(
  item: Bounds,
  frame: Bounds,
  threshold: number,
): boolean {
  const denomX = Math.min(item.width, frame.width);
  const denomY = Math.min(item.height, frame.height);
  if (denomX <= 0 || denomY <= 0) return false;

  const overlapX =
    Math.min(item.x + item.width, frame.x + frame.width) -
    Math.max(item.x, frame.x);
  const overlapY =
    Math.min(item.y + item.height, frame.y + frame.height) -
    Math.max(item.y, frame.y);
  return overlapX / denomX >= threshold && overlapY / denomY >= threshold;
}

export function getIntersectionArea(a: Bounds, b: Bounds): number {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  return x2 > x && y2 > y ? (x2 - x) * (y2 - y) : 0;
}

/**
 * Returns true when `marquee` overlaps the rectangular outline of `nodeBounds`
 * — i.e. either crosses any edge or fully encloses it. Returns false when
 * `marquee` lies strictly inside the interior (touches no edge). Use this for
 * outline-only selection semantics like slice nodes.
 */
export function marqueeOverlapsOutline(nodeBounds: Bounds, marqueeBounds: Bounds): boolean {
  if (getIntersectionArea(nodeBounds, marqueeBounds) <= 0) return false;
  const containedInInterior =
    marqueeBounds.x > nodeBounds.x &&
    marqueeBounds.x + marqueeBounds.width < nodeBounds.x + nodeBounds.width &&
    marqueeBounds.y > nodeBounds.y &&
    marqueeBounds.y + marqueeBounds.height < nodeBounds.y + nodeBounds.height;
  return !containedInInterior;
}

export function getNodeWorldBounds(graph: SceneGraphLike, id: string): Bounds {
  const node = graph.getNode(id);
  if (!node) return { x: 0, y: 0, width: 0, height: 0 };
  const { x, y } = getWorldTransform(graph, id);
  return {
    x,
    y,
    width: node.components.transform.width,
    height: node.components.transform.height,
  };
}
