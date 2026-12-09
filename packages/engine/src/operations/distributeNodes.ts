import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { getNodeWorldBounds } from '../geometry';
import type { Bounds } from '../geometry';
import type { AlignAxis } from './alignNodes';

export interface DistributeDelta {
  x?: number;
  y?: number;
}

/**
 * Compute per-node positional updates that distribute three or more nodes
 * evenly along one axis. The first and last (by start coord) stay put;
 * the interior nodes are repositioned so the gaps between consecutive
 * bounding boxes are equal.
 *
 * Returns a Map keyed by id with `{ x }` or `{ y }` updates for the interior
 * nodes only. Caller wraps the writes in `doc.atomic`. Does not
 * mutate the graph. No-op (empty map) when fewer than 3 nodes are supplied
 * or when the total span is zero / negative (degenerate / overlapping).
 *
 * V1 assumes axis-aligned nodes — the world-space top-left from
 * `getNodeWorldBounds` equals `transform.x` / `transform.y`.
 */
export function distributeNodes(
  graph: SceneGraphLike,
  ids: readonly string[],
  axis: AlignAxis,
): Map<string, DistributeDelta> {
  const out = new Map<string, DistributeDelta>();
  if (ids.length < 3) return out;

  const startKey: 'x' | 'y' = axis === 'horizontal' ? 'x' : 'y';
  const sizeKey: 'width' | 'height' =
    axis === 'horizontal' ? 'width' : 'height';

  const entries: { id: string; bounds: Bounds }[] = [];
  for (const id of ids) {
    const node = graph.getNode(id);
    if (!node) continue;
    entries.push({ id, bounds: getNodeWorldBounds(graph, id) });
  }
  if (entries.length < 3) return out;

  entries.sort((a, b) => a.bounds[startKey] - b.bounds[startKey]);

  const first = entries[0]!.bounds;
  const last = entries[entries.length - 1]!.bounds;
  const totalSpan = last[startKey] + last[sizeKey] - first[startKey];
  const sumOfSizes = entries.reduce((s, e) => s + e.bounds[sizeKey], 0);
  const totalGap = totalSpan - sumOfSizes;
  if (totalGap <= 0) return out;
  const gap = totalGap / (entries.length - 1);

  let cursor = first[startKey] + first[sizeKey] + gap;
  for (let i = 1; i < entries.length - 1; i++) {
    const entry = entries[i]!;
    out.set(entry.id, { [startKey]: cursor } as DistributeDelta);
    cursor += entry.bounds[sizeKey] + gap;
  }
  return out;
}
