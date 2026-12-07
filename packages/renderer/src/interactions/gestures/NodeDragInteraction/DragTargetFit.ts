import {
  concatAffine,
  extendAffineBoxEnvelope,
  invertAffine,
  nodeWorldAffine,
} from '@repo/engine/geometry';
import {
  isCurrentFlexFlowChild,
  resolveTransformedFlowReservation,
} from '@repo/engine/layout';
import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { DragStartBox } from './MultiSelectDrag';

/** Being organized in a section or a group does not make a frame a subframe. */
export function isNestedOrdinaryFrame(
  graph: SceneGraphLike,
  target: BaseNode,
): boolean {
  if (target.type !== 'frame' || target.components.children?.flexLayout)
    return false;
  for (
    let ancestor = graph.getParent(target.id);
    ancestor;
    ancestor = graph.getParent(ancestor.id)
  ) {
    if (ancestor.type === 'frame') return true;
  }
  return false;
}

/** Compare the carried selection's footprint in the target frame's own axes. */
export function fitsOrdinaryFrameDrop(
  graph: SceneGraphLike,
  target: BaseNode,
  rootIds: readonly string[],
  getStartBox: (id: string) => DragStartBox | undefined,
): boolean {
  const { width, height } = target.components.transform;
  const toFrame = invertAffine(nodeWorldAffine(graph, target.id));
  const envelope = {
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  };
  // Equivalent rotated bases can differ by a rounding error at an exact fit.
  const tolerance = 1e-6;
  for (const id of rootIds) {
    const box = getStartBox(id);
    if (!box) continue;
    extendAffineBoxEnvelope(
      envelope,
      concatAffine(toFrame, box.world),
      box.width,
      box.height,
    );
    if (
      envelope.maxX - envelope.minX > width + tolerance ||
      envelope.maxY - envelope.minY > height + tolerance
    )
      return false;
  }
  return true;
}

/** A linear flow has a cross-axis fit limit and can extend along its main axis. */
export function fitsAutoLayoutDrop(child: BaseNode, target: BaseNode): boolean {
  const { width, height } = resolveTransformedFlowReservation(
    child.components.transform,
  );
  const bounds = target.components.transform;
  const tolerance = 1e-6;
  const fitsWidth = width <= bounds.width + tolerance;
  const fitsHeight = height <= bounds.height + tolerance;
  if (fitsWidth && fitsHeight) return true;
  const layout = target.components.children?.flexLayout;
  if (!layout || layout.wrap || !isCurrentFlexFlowChild(child)) return false;
  return layout.direction === 'horizontal' ? fitsHeight : fitsWidth;
}
