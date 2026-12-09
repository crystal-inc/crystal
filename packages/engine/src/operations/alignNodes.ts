import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { computeCombinedBounds, getNodeWorldBounds } from '../geometry';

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
 * Returns a Map keyed by id with `{ x }` or `{ y }` updates. Caller wraps
 * the writes in `doc.atomic`. Does not mutate the graph.
 *
 * V1 assumes axis-aligned nodes (no rotation): the world-space top-left
 * returned by `getNodeWorldBounds` equals `transform.x` / `transform.y`
 * for axis-aligned nodes. Rotated-node alignment is out of scope.
 */
export function alignNodes(
  graph: SceneGraphLike,
  ids: readonly string[],
  axis: AlignAxis,
  anchor: AlignAnchor,
): Map<string, AlignDelta> {
  const out = new Map<string, AlignDelta>();
  if (ids.length === 0) return out;

  const bbox = computeCombinedBounds(graph, new Set(ids));
  if (!Number.isFinite(bbox.x) || !Number.isFinite(bbox.y)) return out;

  const targetAxis: 'x' | 'y' = axis === 'horizontal' ? 'x' : 'y';
  const bboxStart = axis === 'horizontal' ? bbox.x : bbox.y;
  const bboxSize = axis === 'horizontal' ? bbox.width : bbox.height;

  for (const id of ids) {
    const node = graph.getNode(id);
    if (!node) continue;
    const worldBounds = getNodeWorldBounds(graph, id);
    const nodeSize =
      axis === 'horizontal' ? worldBounds.width : worldBounds.height;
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
    out.set(id, { [targetAxis]: target } as AlignDelta);
  }
  return out;
}
