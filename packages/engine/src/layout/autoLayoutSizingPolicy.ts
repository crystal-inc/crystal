import type { BaseNode } from '../nodes/types';
import type { FlexItemSizing, FlexLayout } from './flex/types';
import { isCurrentFlexFlowChild } from './flex/createAuthoredFlexState';

/** Fill is meaningful only on an in-flow child of a linear container. */
export function canFillAutoLayoutAxis(
  node: BaseNode,
  parentLayout: FlexLayout | null,
  axis: 'horizontal' | 'vertical',
): boolean {
  return (
    !!parentLayout &&
    isCurrentFlexFlowChild(node) &&
    !(parentLayout.wrap && parentLayout.direction !== axis)
  );
}

/** Last-authored child Fill wins over a conflicting parent Hug axis. */
export function childFillFixesParent(
  node: BaseNode,
  parentLayout: FlexLayout,
  flowChildren: readonly BaseNode[],
  axis: 'horizontal' | 'vertical',
  value: FlexItemSizing,
): boolean {
  return (
    value === 'fill' &&
    parentLayout.sizing[axis] === 'hug' &&
    (parentLayout.direction === axis ||
      flowChildren.every(
        (child) =>
          child.id === node.id ||
          child.components.layoutChild?.sizing[axis] === 'fill',
      ))
  );
}

/** A container switching to Hug only fixes Fill children when their Fill
 * would make that axis circular: always on the main axis, or when every flow
 * child fills the cross axis and none can provide a fixed extent. */
export function containerHugFixesFillChildren(
  layout: FlexLayout,
  flowChildren: readonly BaseNode[],
  axis: 'horizontal' | 'vertical',
): boolean {
  return (
    layout.direction === axis ||
    (flowChildren.length > 0 &&
      flowChildren.every(
        (child) => child.components.layoutChild?.sizing[axis] === 'fill',
      ))
  );
}
