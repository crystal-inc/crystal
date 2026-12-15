import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { Bounds } from '../geometry';
import { canAlignNodes, type AlignAxis } from './alignNodes';
import { nodeVisualWorldBounds, shiftAlongWorldAxis } from './shiftAlongAxis';
import { resolveAlignmentSet } from './resolveAlignmentSet';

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
 * Measured in WORLD space on each node's VISUAL box, exactly like
 * `alignNodes`; the values returned are new LOCAL `x`/`y` (only the fields
 * that change), so nested and rotated-parent layers land where the gaps say.
 *
 * Distributes the alignment set (see `resolveAlignmentSet`): a layer whose
 * ancestor is also selected moves with that ancestor only.
 *
 * Caller wraps the writes in `doc.atomic`. Does not mutate the graph.
 * No-op (empty map) when fewer than 3 nodes are supplied or when the total
 * span is zero / negative (degenerate / overlapping).
 */
export function distributeNodes(
  graph: SceneGraphLike,
  selectedIds: readonly string[],
  axis: AlignAxis,
): Map<string, DistributeDelta> {
  const out = new Map<string, DistributeDelta>();
  const ids = resolveAlignmentSet(graph, selectedIds);
  if (ids.length < 3) return out;

  const startKey: 'x' | 'y' = axis === 'horizontal' ? 'x' : 'y';
  const sizeKey: 'width' | 'height' =
    axis === 'horizontal' ? 'width' : 'height';

  const entries: { id: string; bounds: Bounds }[] = [];
  for (const id of ids) {
    const bounds = nodeVisualWorldBounds(graph, id);
    if (bounds) entries.push({ id, bounds });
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
    const update = shiftAlongWorldAxis(
      graph,
      entry.id,
      axis,
      cursor - entry.bounds[startKey],
    );
    if (update.x !== undefined || update.y !== undefined)
      out.set(entry.id, update);
    cursor += entry.bounds[sizeKey] + gap;
  }
  return out;
}

/**
 * Whether a distribute has three or more layers to space out, each of which
 * an align could also move (no flow child: its layout places it).
 */
export function canDistributeNodes(
  graph: SceneGraphLike,
  ids: readonly string[],
): boolean {
  return (
    resolveAlignmentSet(graph, ids).length >= 3 && canAlignNodes(graph, ids)
  );
}
