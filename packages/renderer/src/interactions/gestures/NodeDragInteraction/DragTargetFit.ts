import { isCurrentFlexFlowChild } from '@repo/engine/layout';
import type { BaseNode } from '@repo/engine/nodes';

/** Ordinary outer frames still accept items that intentionally protrude. */
export function checksDragTargetFit(
  target: BaseNode,
  singleRoot: boolean,
): boolean {
  return (
    !!target.components.children?.flexLayout ||
    (singleRoot && target.type === 'frame' && target.parentId !== null)
  );
}

/** A linear flow has a cross-axis fit limit and can extend along its main axis. */
export function fitsDragTarget(child: BaseNode, target: BaseNode): boolean {
  const { width, height } = child.components.transform;
  const bounds = target.components.transform;
  const fitsWidth = width <= bounds.width;
  const fitsHeight = height <= bounds.height;
  if (fitsWidth && fitsHeight) return true;
  const layout = target.components.children?.flexLayout;
  if (!layout || layout.wrap || !isCurrentFlexFlowChild(child)) return false;
  return layout.direction === 'horizontal' ? fitsHeight : fitsWidth;
}
