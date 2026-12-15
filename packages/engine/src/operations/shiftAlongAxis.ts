import type { SceneGraphLike } from '../scene/SceneGraphLike';
import {
  boundsFromPoints,
  getNodeWorldCorners,
  localPositionAfterWorldShift,
} from '../geometry';
import type { Bounds } from '../geometry';
import type { AlignAxis } from './alignNodes';

/** A stored-position update: only the local fields that actually change. */
export interface PositionUpdate {
  x?: number;
  y?: number;
}

/**
 * A node's VISUAL world box: the axis-aligned bounds of its rotated corners,
 * which is what a designer sees and what the selection box is built from.
 * `null` when the node is missing or its geometry is not finite.
 */
export function nodeVisualWorldBounds(
  graph: SceneGraphLike,
  id: string,
): Bounds | null {
  const corners = getNodeWorldCorners(graph, id);
  if (!corners) return null;
  const bounds = boundsFromPoints(corners);
  return Number.isFinite(bounds.x) && Number.isFinite(bounds.y) ? bounds : null;
}

/**
 * The stored-position update that moves a node `delta` world units along one
 * world axis. Under a rotated parent one world axis maps onto both local
 * axes, so either field may change; a field whose value is unchanged is left
 * out so the write never touches (or re-rounds) it.
 */
export function shiftAlongWorldAxis(
  graph: SceneGraphLike,
  id: string,
  axis: AlignAxis,
  delta: number,
): PositionUpdate {
  const node = graph.getNode(id);
  if (!node || delta === 0) return {};
  const shift = axis === 'horizontal' ? { x: delta, y: 0 } : { x: 0, y: delta };
  const next = localPositionAfterWorldShift(graph, id, shift);
  const { x, y } = node.components.transform;
  const update: PositionUpdate = {};
  if (Math.abs(next.x - x) > 1e-9) update.x = next.x;
  if (Math.abs(next.y - y) > 1e-9) update.y = next.y;
  return update;
}
