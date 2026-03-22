import { getWorldTransform } from './worldTransform';
import { DROP_OVERLAP_THRESHOLD } from '@/constants/canvas';
import type { Bounds } from '@/types/geometry';
import type { SceneNode } from '@/types/nodes';

/**
 * Returns true if `item` overlaps `frame` enough to be considered "inside" it.
 * Checks each axis independently: both item width and item height must overlap
 * the frame by at least DROP_OVERLAP_THRESHOLD (55%).
 *
 * This is the single source of truth for frame containment detection —
 * used both when deciding whether to reparent a node into a frame on canvas drag
 * (InteractionHandler.findDropTargetFrame) and when deciding whether to release
 * an escape lock (tryReleaseEscapeLock in features/editor/locks).
 * Keeping the same check in both places ensures consistent behaviour.
 */
export function overlapsFrame(item: Bounds, frame: Bounds): boolean {
  const denomX = Math.min(item.width, frame.width);
  const denomY = Math.min(item.height, frame.height);
  if (denomX <= 0 || denomY <= 0) return false;

  const overlapX = Math.min(item.x + item.width, frame.x + frame.width) - Math.max(item.x, frame.x);
  const overlapY = Math.min(item.y + item.height, frame.y + frame.height) - Math.max(item.y, frame.y);
  // We divide by the smaller of the two dimensions so that items larger than
  // the frame can still be dropped into it. If we divided by item.width alone,
  // overlapX could never reach 55% of a very wide item (since overlapX is
  // capped by frame.width). Using min() means: when item < frame we check that
  // ≥55% of the item is covered (original behaviour); when item > frame we
  // check that ≥55% of the frame is covered by the item instead.
  return overlapX / denomX >= DROP_OVERLAP_THRESHOLD && overlapY / denomY >= DROP_OVERLAP_THRESHOLD;
}

export function getIntersectionArea(a: Bounds, b: Bounds): number {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  return x2 > x && y2 > y ? (x2 - x) * (y2 - y) : 0;
}

export function getNodeWorldBounds(nodes: Map<string, SceneNode>, id: string): Bounds {
  const node = nodes.get(id)!;
  const { x, y } = getWorldTransform(nodes, id);
  return { x, y, width: node.width, height: node.height };
}

export function getParentWorldOffset(
  nodes: Map<string, SceneNode>,
  parentId: string | null,
): { x: number; y: number } {
  if (!parentId) return { x: 0, y: 0 };
  const { x, y } = getWorldTransform(nodes, parentId);
  return { x, y };
}
