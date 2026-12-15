import type { BaseNode, TextComponent } from '../nodes/types';
import type {
  FlexItemLayout,
  FlexItemSizing,
  FlexLayout,
  FlexSizeBounds,
} from './flex/types';
import { isCurrentFlexFlowChild } from './flex/createAuthoredFlexState';
import { resolveCurrentLayoutBox } from './flex/resolveCurrentLayoutBox';
import { getNodeAutoLayout } from './access';

type PhysicalAxis = 'horizontal' | 'vertical';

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

/** The sizing a MANUAL size edit, a canvas handle drag or a typed W/H,
 * leaves on one physical axis. A Hug container axis becomes Fixed, or the
 * container would hug the authored size straight back. A child axis becomes
 * Fixed when it was Fill, or Fill when the edit sized it to exactly the space
 * its parent offers (`fillsAvailableSpace`, see `autoLayoutFillExtent`).
 * Absent fields mean "unchanged". */
export function manualResizeSizing(
  node: BaseNode,
  parentLayout: FlexLayout | null,
  axis: PhysicalAxis,
  fillsAvailableSpace = false,
): { readonly container?: 'fixed'; readonly item?: 'fixed' | 'fill' } {
  const ownLayout = getNodeAutoLayout(node);
  const itemSizing = node.components.layoutChild?.sizing[axis];
  const item =
    parentLayout && fillsAvailableSpace && itemSizing !== 'fill'
      ? ('fill' as const)
      : parentLayout && !fillsAvailableSpace && itemSizing === 'fill'
        ? ('fixed' as const)
        : undefined;
  return {
    ...(ownLayout?.sizing[axis] === 'hug' && { container: 'fixed' as const }),
    ...(item && { item }),
  };
}

/** The size on `axis` at which a child takes the FULL space its auto-layout
 * parent offers, the size a manual resize turns into Fill, or null when no
 * such size exists. Counter axis: the parent's whole content extent. Main
 * axis: what the content extent leaves after the other flow children and the
 * gaps between them. The parent axis must be Fixed (a Hug parent grows with
 * the child, so it offers no fixed space), and a main axis needs packed
 * distribution, no wrap and no other Fill sibling, with any of those the
 * remaining space is not a single number. */
export function autoLayoutFillExtent(
  parent: BaseNode,
  parentLayout: FlexLayout,
  node: BaseNode,
  flowChildren: readonly BaseNode[],
  axis: PhysicalAxis,
): number | null {
  if (
    !canFillAutoLayoutAxis(node, parentLayout, axis) ||
    parentLayout.sizing[axis] !== 'fixed'
  )
    return null;
  const insets = resolveCurrentLayoutBox(parent)?.contentInsets;
  if (!insets) return null;
  const { width, height } = parent.components.transform;
  const content =
    axis === 'horizontal'
      ? width - insets.left - insets.right
      : height - insets.top - insets.bottom;
  let extent = content;
  if (parentLayout.direction === axis) {
    const others = flowChildren.filter((child) => child.id !== node.id);
    if (
      parentLayout.wrap ||
      parentLayout.distribution.mode !== 'packed' ||
      others.some(
        (child) => child.components.layoutChild?.sizing[axis] === 'fill',
      )
    )
      return null;
    const field = axis === 'horizontal' ? 'width' : 'height';
    extent -=
      others.reduce(
        (sum, child) => sum + child.components.transform[field],
        0,
      ) +
      parentLayout.distribution.gap * others.length;
  }
  return Number.isFinite(extent) && extent > 0 ? extent : null;
}

type TextAutoResize = TextComponent['autoResize'];

/** Text has no Hug sizing of its own: Hug on a text axis is its auto-size
 * mode. Each mode is a (width hugs, height hugs) pair (fixed (no, no),
 * auto-height (no, yes), auto-width (yes, no), auto-both (yes, yes)) and
 * hugging an axis sets that axis' half, keeping the other. */
export function textAutoResizeHugging(
  current: TextAutoResize,
  axes: readonly PhysicalAxis[],
): TextAutoResize {
  const width =
    axes.includes('horizontal') ||
    current === 'auto-width' ||
    current === 'auto-both';
  const height =
    axes.includes('vertical') ||
    current === 'auto-height' ||
    current === 'auto-both';
  return width
    ? height
      ? 'auto-both'
      : 'auto-width'
    : height
      ? 'auto-height'
      : 'fixed';
}

/**
 * What a child keeps of its item layout when its parent stops being auto
 * layout. Its geometry has already been materialized, so Fill and Hug have
 * nothing left to resolve against and become Fixed (the size they resolved
 * to). Min/max and the Absolute flag are the designer's settings and are kept,
 * so adding auto layout again finds them. `null` when nothing is left worth
 * storing, i.e. the item was the default.
 */
export function itemLayoutWithoutAutoLayout(
  item: FlexItemLayout | undefined,
): FlexItemLayout | null {
  if (!item) return null;
  const hasBounds = (bounds: FlexSizeBounds) =>
    bounds.min !== undefined || bounds.max !== undefined;
  if (
    item.participation !== 'absolute' &&
    !hasBounds(item.bounds.horizontal) &&
    !hasBounds(item.bounds.vertical)
  )
    return null;
  return {
    sizing: { horizontal: 'fixed', vertical: 'fixed' },
    participation: item.participation,
    bounds: item.bounds,
  };
}
