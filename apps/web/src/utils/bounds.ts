import { getWorldTransform } from './worldTransform';
import type { Bounds } from '@/types/geometry';
import type { SceneNode } from '@/types/nodes';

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
