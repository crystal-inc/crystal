import type { Bounds } from '../geometry/types';
import { hasComponent } from '../nodes/guards';
import type { BaseNode } from '../nodes/types';
import { containerHugFixesFillChildren } from './autoLayoutSizingPolicy';
import { DEFAULT_FLEX_ITEM_LAYOUT, DEFAULT_FLEX_LAYOUT } from './defaults';
import {
  isCurrentFlexFlowChild,
  resolveLayoutStroke,
  resolveTransformedFlowReservation,
  type FlexItemLayout,
  type FlexLayout,
} from './flex';
import { inferCurrentLayoutFromBounds, sortByPrimaryAxis } from './inference';
import { inferSnapshotAutoLayout } from './inferSnapshotAutoLayout';
import { reproducesFlowGeometry } from './reproducesFlowGeometry';

/** What adding auto layout to one host writes, decided once for commit and preview. */
export interface AutoLayoutCreationPlan {
  /** The host's new Flex layout, with the caller's overrides applied. */
  readonly layout: FlexLayout;
  /**
   * The host's full structural child order. Flow children are in on-screen
   * order along the flow axis; every other child (hidden, absolute) keeps
   * its slot. Equal to the current order when nothing needs to move.
   */
  readonly childOrder: readonly string[];
  /** Excluded backdrops, stacked variants and Fill children corrected for Hug. */
  readonly childLayouts: ReadonlyMap<string, FlexItemLayout>;
}

/**
 * Plan "add auto layout" on `host`, whose current children are `children` in
 * structural order. Pure: the product commit and the workspace preview both
 * apply this one plan, so what the preview shows is what the commit writes.
 *
 * The layout is inferred from the children's boxes in the host's own space
 * (`inferCurrentLayoutFromBounds`, which states the nothing-moves rule),
 * measured inside any participating stroke. Children are re-ordered into
 * on-screen order, because a flow places them by structural order: keeping
 * layer order would swap children that are layered differently from how they
 * sit. A pre-existing frame owns its size. A new wrapper or converted group
 * gets its size from the selection, even if its bounds match a frame exactly.
 */
export function planAutoLayoutCreation(
  host: BaseNode,
  children: readonly BaseNode[],
  overrides?: Partial<FlexLayout>,
  source: 'frame' | 'selection' = 'frame',
): AutoLayoutCreationPlan {
  const childLayouts = new Map<string, FlexItemLayout>();
  const candidates = children.filter(isCurrentFlexFlowChild);
  const boxes = new Map(
    candidates.map((child) => [
      child.id,
      resolveTransformedFlowReservation(child.components.transform),
    ]),
  );
  const variants = hasComponent(host, 'componentSet');
  const absolute = variants
    ? overlappingVariants(candidates)
    : new Set<string>();
  if (!variants && source === 'frame' && hasBackdrop(host, candidates, boxes))
    absolute.add(candidates[0]!.id);
  for (const child of candidates) {
    if (!absolute.has(child.id)) continue;
    childLayouts.set(child.id, {
      ...(child.components.layoutChild ?? DEFAULT_FLEX_ITEM_LAYOUT),
      participation: 'absolute',
    });
  }
  const flow = candidates.filter((child) => !absolute.has(child.id));
  const { width, height } = host.components.transform;
  const stroke = resolveLayoutStroke(
    host,
    overrides?.strokesIncludedInLayout ??
      DEFAULT_FLEX_LAYOUT.strokesIncludedInLayout,
  );
  const rows =
    !overrides ||
    Object.keys(overrides).every(
      (key) => key === 'direction' && overrides.direction === 'horizontal',
    )
      ? inferTileRows(host, flow, boxes, stroke)
      : null;
  const inferred =
    rows?.layout ??
    inferCurrentLayoutFromBounds(
      flow.map((child) => boxes.get(child.id)!),
      {
        x: stroke.left,
        y: stroke.top,
        width: Math.max(0, width - stroke.left - stroke.right),
        height: Math.max(0, height - stroke.top - stroke.bottom),
      },
      overrides?.direction,
      {
        source,
        sizing: overrides?.sizing,
        distribution: overrides?.distribution,
      },
    );
  const layout = mergeFlexLayout(inferred, overrides);

  const ordered =
    rows?.order ??
    sortByPrimaryAxis(flow, (child) => boxes.get(child.id)!, layout.direction);
  if (!overrides?.stacking && layout.distribution.gap < 0 && flow.length > 1) {
    // Reversing the flow of an overlapping stack must also reverse its paint order.
    if (
      flow.length === children.length &&
      ordered.every((child, i) => child === flow[flow.length - 1 - i])
    )
      layout.stacking = 'first-on-top';
    else if (
      !overrides?.distribution &&
      !ordered.every((child, i) => child === flow[i])
    )
      layout.distribution = { mode: 'packed', gap: 0 };
  }
  let next = 0;
  const flowIds = new Set(flow.map((child) => child.id));
  const childOrder = children.map((child) =>
    flowIds.has(child.id) ? ordered[next++]!.id : child.id,
  );

  // Reuse the last-authored Hug policy; never infer Fill or rewrite text modes.
  for (const axis of ['horizontal', 'vertical'] as const) {
    if (
      layout.sizing[axis] !== 'hug' ||
      !containerHugFixesFillChildren(layout, flow, axis)
    )
      continue;
    for (const child of flow) {
      const item = childLayouts.get(child.id) ?? child.components.layoutChild;
      if (item?.sizing[axis] === 'fill')
        childLayouts.set(child.id, {
          ...item,
          sizing: { ...item.sizing, [axis]: 'fixed' },
        });
    }
  }

  return { layout, childOrder, childLayouts };
}

/** A backmost rectangle exactly covering the frame, with smaller content
 * inside it, would displace that entire content if treated as a row item. */
function hasBackdrop(
  host: BaseNode,
  candidates: readonly BaseNode[],
  boxes: ReadonlyMap<string, Bounds>,
): boolean {
  const back = candidates[0];
  if (back?.type !== 'rect' || candidates.length < 2) return false;
  const { width, height } = host.components.transform;
  const box = back.components.transform;
  if (
    box.rotation ||
    box.skew ||
    box.x !== 0 ||
    box.y !== 0 ||
    box.width !== width ||
    box.height !== height
  )
    return false;
  return candidates.every((child, index) => {
    if (index === 0) return true;
    const item = boxes.get(child.id)!;
    return (
      item.x >= 0 &&
      item.y >= 0 &&
      item.x + item.width <= width &&
      item.y + item.height <= height &&
      (item.width < width || item.height < height)
    );
  });
}

/** A shorter last row is still a row. Check for a shared row first, then
 * let the snapshot solver prove every tile stays in flow at its old box. */
function inferTileRows(
  host: BaseNode,
  flow: readonly BaseNode[],
  boxes: ReadonlyMap<string, Bounds>,
  stroke: Readonly<FlexLayout['padding']>,
) {
  if (flow.length < 3) return null;
  // A short centred tile starts lower than its taller neighbour. Split
  // into non-overlapping bands before sorting within each band by x.
  const rows: BaseNode[][] = [];
  let bottom = -Infinity;
  for (const child of sortByPrimaryAxis(
    flow,
    (item) => boxes.get(item.id)!,
    'vertical',
  )) {
    const sizing = child.components.layoutChild?.sizing;
    if (sizing && (sizing.horizontal === 'fill' || sizing.vertical === 'fill'))
      return null;
    const box = boxes.get(child.id)!;
    if (!rows.length || box.y >= bottom) rows.push([]);
    rows[rows.length - 1]!.push(child);
    bottom = Math.max(bottom, box.y + box.height);
  }
  if (rows.length < 2 || rows.length === flow.length) return null;
  const order = rows.flatMap((row) =>
    sortByPrimaryAxis(row, (item) => boxes.get(item.id)!, 'horizontal'),
  );
  const snapshot = inferSnapshotAutoLayout(host, order, 'horizontal');
  if (
    !snapshot?.layout.wrap ||
    (snapshot.layout.counterAxis.gap ?? 0) < 0 ||
    snapshot.flowIds.length !== flow.length
  )
    return null;
  const { padding } = snapshot.layout;
  const inner = {
    top: padding.top - stroke.top,
    right: padding.right - stroke.right,
    bottom: padding.bottom - stroke.bottom,
    left: padding.left - stroke.left,
  };
  if (Object.values(inner).some((inset) => inset < 0)) return null;
  let layout: FlexLayout = {
    ...snapshot.layout,
    padding: inner,
    strokesIncludedInLayout: DEFAULT_FLEX_LAYOUT.strokesIncludedInLayout,
  };
  // Keep the blank space beyond a cluster usable for alignment. Reducing
  // horizontal padding can pull the next tile onto this row, so accept each
  // axis independently and only when every original position is preserved.
  for (const [axis, start, end] of [
    ['vertical', 'top', 'bottom'],
    ['horizontal', 'left', 'right'],
  ] as const) {
    if (inner[start] === inner[end]) continue;
    const inset = Math.min(inner[start], inner[end]);
    const candidate: FlexLayout = {
      ...layout,
      alignment: {
        ...layout.alignment,
        [axis]: inner[start] < inner[end] ? 'start' : 'end',
      },
      padding: { ...layout.padding, [start]: inset, [end]: inset },
    };
    if (reproducesFlowGeometry(host, order, candidate)) layout = candidate;
  }
  return { order, layout };
}

/**
 * A Component Set's variants are often stacked on top of each other. Keep the
 * first variant of each overlapping cluster (in layer order) in the flow and
 * leave the rest Absolute, where they are, instead of spreading them out.
 */
function overlappingVariants(children: readonly BaseNode[]): Set<string> {
  const flow: Bounds[] = [];
  const absolute = new Set<string>();
  for (const child of children) {
    const box = child.components.transform;
    if (flow.some((other) => boxesOverlap(other, box))) absolute.add(child.id);
    else flow.push(box);
  }
  return absolute;
}

function boxesOverlap(left: Bounds, right: Bounds): boolean {
  return (
    left.x < right.x + right.width &&
    right.x < left.x + left.width &&
    left.y < right.y + right.height &&
    right.y < left.y + left.height
  );
}

/** A partial layout over a complete one; nested groups replace as a whole. */
export function mergeFlexLayout(
  base: FlexLayout,
  patch: Partial<FlexLayout> | undefined,
): FlexLayout {
  if (!patch) return base;
  return {
    ...base,
    ...patch,
    sizing: patch.sizing ?? base.sizing,
    alignment: patch.alignment ?? base.alignment,
    distribution: patch.distribution ?? base.distribution,
    counterAxis: patch.counterAxis ?? base.counterAxis,
    padding: patch.padding ?? base.padding,
  };
}
