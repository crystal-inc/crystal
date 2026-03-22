import type { SceneNode } from '@/types/nodes';
import type { Bounds, Point } from '@/types/geometry';
import { getWorldTransform } from './worldTransform';

/**
 * Computes axis-aligned bounding box for a set of nodes in world-space.
 * Accounts for node rotation by computing rotated corner positions.
 */
export function computeCombinedBounds(
  nodes: Map<string, SceneNode>,
  ids: Set<string>,
): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const id of ids) {
    const node = nodes.get(id);
    if (!node) continue;
    const world = getWorldTransform(nodes, id);
    const corners = getRotatedCornersWorld(
      world.x, world.y, node.width, node.height, world.rotation,
    );
    for (const c of corners) {
      minX = Math.min(minX, c.x);
      minY = Math.min(minY, c.y);
      maxX = Math.max(maxX, c.x);
      maxY = Math.max(maxY, c.y);
    }
  }

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Returns 4 corners of a rotated rectangle in world-space. Origin is top-left (wx, wy). */
export function getRotatedCornersWorld(
  wx: number, wy: number, w: number, h: number, rotationDeg: number,
): Point[] {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = wx + w / 2;
  const cy = wy + h / 2;
  const hw = w / 2;
  const hh = h / 2;
  return [
    { x: cx + (-hw) * cos - (-hh) * sin, y: cy + (-hw) * sin + (-hh) * cos },
    { x: cx + hw * cos - (-hh) * sin,    y: cy + hw * sin + (-hh) * cos },
    { x: cx + hw * cos - hh * sin,       y: cy + hw * sin + hh * cos },
    { x: cx + (-hw) * cos - hh * sin,    y: cy + (-hw) * sin + hh * cos },
  ];
}
