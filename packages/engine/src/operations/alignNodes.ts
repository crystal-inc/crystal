import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { computeCombinedBounds } from '../geometry';
import { filterToTopLevel } from '../scene/hierarchy';
import { nodeVisualWorldBounds, shiftAlongWorldAxis } from './shiftAlongAxis';

export type AlignAxis = 'horizontal' | 'vertical';
export type AlignAnchor = 'start' | 'center' | 'end';

export interface AlignDelta {
  x?: number;
  y?: number;
}

/**
 * Compute per-node positional updates that align a selection.
 *   axis=horizontal, anchor=start  → align left
 *   axis=horizontal, anchor=center → align centre H
 *   axis=horizontal, anchor=end    → align right
 *   axis=vertical,   anchor=start  → align top
 *   axis=vertical,   anchor=center → align centre V
 *   axis=vertical,   anchor=end    → align bottom
 *
 * Everything is measured in WORLD space on each layer's VISUAL box (the
 * bounds of its rotated corners), so a nested or rotated layer lines up with
 * what is drawn. The values returned are each layer's new LOCAL `x`/`y`: the
 * world offset is mapped into the layer's parent space, which under a rotated
 * parent can change both fields (see `shiftAlongWorldAxis`). Only changed
 * fields are present, and layers already in place are omitted. A layer whose
 * ancestor is also selected is skipped: the ancestor carries it.
 *
 * Caller wraps the writes in `doc.atomic`. Does not mutate the graph.
 */
export function alignNodes(
  graph: SceneGraphLike,
  ids: readonly string[],
  axis: AlignAxis,
  anchor: AlignAnchor,
): Map<string, AlignDelta> {
  const out = new Map<string, AlignDelta>();
  const targets = filterToTopLevel(graph, ids);
  if (targets.length === 0) return out;

  const bbox = computeCombinedBounds(graph, new Set(targets));
  if (!Number.isFinite(bbox.x) || !Number.isFinite(bbox.y)) return out;

  const bboxStart = axis === 'horizontal' ? bbox.x : bbox.y;
  const bboxSize = axis === 'horizontal' ? bbox.width : bbox.height;

  for (const id of targets) {
    const bounds = nodeVisualWorldBounds(graph, id);
    if (!bounds) continue;
    const nodeStart = axis === 'horizontal' ? bounds.x : bounds.y;
    const nodeSize = axis === 'horizontal' ? bounds.width : bounds.height;
    let target: number;
    switch (anchor) {
      case 'start':
        target = bboxStart;
        break;
      case 'center':
        target = bboxStart + bboxSize / 2 - nodeSize / 2;
        break;
      case 'end':
        target = bboxStart + bboxSize - nodeSize;
        break;
    }
    const update = shiftAlongWorldAxis(graph, id, axis, target - nodeStart);
    if (update.x !== undefined || update.y !== undefined) out.set(id, update);
  }
  return out;
}
