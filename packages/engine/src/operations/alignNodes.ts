import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { BaseNode } from '../nodes/types';
import {
  computeCombinedBounds,
  getNodePositionBoundsInParent,
  nodeWorldAffine,
  unionBounds,
  type Affine2D,
  type Bounds,
} from '../geometry';
import { flowContainerOf } from '../layout/access';
import { resolveAlignmentSet } from './resolveAlignmentSet';
import { nodeVisualWorldBounds, shiftAlongWorldAxis } from './shiftAlongAxis';

export type AlignAxis = 'horizontal' | 'vertical';
export type AlignAnchor = 'start' | 'center' | 'end';
export type AlignTarget = 'selection' | 'parent';

export interface AlignDelta {
  x?: number;
  y?: number;
}

/**
 * Whether an align has anything to move. Measured on the alignment set, so a
 * descendant of a selected layer neither counts nor blocks.
 */
export function canAlignNodes(
  graph: SceneGraphLike,
  ids: readonly string[],
): boolean {
  return canAlignRoots(graph, resolveAlignmentSet(graph, ids));
}

/** A lone root has no reference box. Flow children are placed by their layout. */
function canAlignRoots(
  graph: SceneGraphLike,
  roots: readonly string[],
): boolean {
  return (
    roots.length > 0 &&
    roots.every((id) => {
      const node = graph.getNode(id);
      if (!node) return false;
      const parent = graph.getParent(id);
      return (
        (roots.length > 1 || parent !== null) && !flowContainerOf(node, parent)
      );
    })
  );
}

function anchorPosition(
  bounds: Bounds,
  axis: AlignAxis,
  anchor: AlignAnchor,
): number {
  const start = axis === 'horizontal' ? bounds.x : bounds.y;
  const size = axis === 'horizontal' ? bounds.width : bounds.height;
  return (
    start + (anchor === 'start' ? 0 : anchor === 'center' ? size / 2 : size)
  );
}

const OPPOSITE_ANCHOR: Record<AlignAnchor, AlignAnchor> = {
  start: 'end',
  center: 'center',
  end: 'start',
};

/**
 * The parent axis and anchor that carry an on-screen alignment: the parent
 * axis drawn closest to the requested one, with its anchor swapped when that
 * axis is drawn reversed. "Align left" thus reaches the edge drawn on the left
 * under a rotated or flipped parent, as it does for a multi-layer selection.
 */
function parentAlignment(
  parentWorld: Affine2D,
  axis: AlignAxis,
  anchor: AlignAnchor,
): { axis: AlignAxis; anchor: AlignAnchor } {
  const { a, b, c, d } = parentWorld;
  // How far each local axis runs along the requested world axis.
  const alongX = (axis === 'horizontal' ? a : b) / (Math.hypot(a, b) || 1);
  const alongY = (axis === 'horizontal' ? c : d) / (Math.hypot(c, d) || 1);
  const horizontal =
    axis === 'horizontal'
      ? Math.abs(alongX) >= Math.abs(alongY)
      : Math.abs(alongX) > Math.abs(alongY);
  const reversed = (horizontal ? alongX : alongY) < 0;
  return {
    axis: horizontal ? 'horizontal' : 'vertical',
    anchor: reversed ? OPPOSITE_ANCHOR[anchor] : anchor,
  };
}

/** Move each sibling set as one block inside its parent's box. */
function alignToParents(
  graph: SceneGraphLike,
  ids: readonly string[],
  axis: AlignAxis,
  anchor: AlignAnchor,
): Map<string, AlignDelta> {
  const siblings = new Map<string, BaseNode[]>();
  for (const id of ids) {
    const node = graph.getNode(id);
    if (!node?.parentId) continue;
    const group = siblings.get(node.parentId);
    if (group) group.push(node);
    else siblings.set(node.parentId, [node]);
  }
  const out = new Map<string, AlignDelta>();
  for (const [parentId, nodes] of siblings) {
    const parent = graph.getNode(parentId);
    const block = unionBounds(nodes.map(getNodePositionBoundsInParent));
    if (!parent || !block) continue;
    const local = parentAlignment(
      nodeWorldAffine(graph, parentId),
      axis,
      anchor,
    );
    const field = local.axis === 'horizontal' ? 'x' : 'y';
    const { width, height } = parent.components.transform;
    const offset =
      anchorPosition({ x: 0, y: 0, width, height }, local.axis, local.anchor) -
      anchorPosition(block, local.axis, local.anchor);
    if (!Number.isFinite(offset) || Math.abs(offset) <= 1e-9) continue;
    for (const node of nodes) {
      out.set(node.id, { [field]: node.components.transform[field] + offset });
    }
  }
  return out;
}

/**
 * Aligns the alignment set (see `resolveAlignmentSet`). A single layer aligns
 * to its parent. Multiple layers normally align their visual world boxes to
 * one another; `target: 'parent'` (Shift-click) aligns each sibling set to its
 * parent instead. Returns only changed local coordinates, without writes.
 */
export function alignNodes(
  graph: SceneGraphLike,
  selectedIds: readonly string[],
  axis: AlignAxis,
  anchor: AlignAnchor,
  target?: AlignTarget,
): Map<string, AlignDelta> {
  const out = new Map<string, AlignDelta>();
  const ids = resolveAlignmentSet(graph, selectedIds);
  if (!canAlignRoots(graph, ids)) return out;
  if ((target ?? (ids.length === 1 ? 'parent' : 'selection')) === 'parent')
    return alignToParents(graph, ids, axis, anchor);

  const bbox = computeCombinedBounds(graph, new Set(ids));
  const destination = anchorPosition(bbox, axis, anchor);
  if (!Number.isFinite(destination)) return out;
  for (const id of ids) {
    const bounds = nodeVisualWorldBounds(graph, id);
    if (!bounds) continue;
    const offset = destination - anchorPosition(bounds, axis, anchor);
    const update = shiftAlongWorldAxis(graph, id, axis, offset);
    if (update.x !== undefined || update.y !== undefined) out.set(id, update);
  }
  return out;
}
