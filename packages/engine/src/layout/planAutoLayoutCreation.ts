import type { Bounds } from '../geometry/types';
import { hasComponent } from '../nodes/guards';
import type { BaseNode } from '../nodes/types';
import { containerHugFixesFillChildren } from './autoLayoutSizingPolicy';
import { DEFAULT_FLEX_ITEM_LAYOUT } from './defaults';
import {
  isCurrentFlexFlowChild,
  resolveTransformedFlowReservation,
  type FlexItemLayout,
  type FlexLayout,
} from './flex';
import { inferCurrentLayoutFromBounds, sortByPrimaryAxis } from './inference';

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
  /** Fill children a Hug host would otherwise contradict, turned Fixed. */
  readonly childLayouts: ReadonlyMap<string, FlexItemLayout>;
}

/**
 * Plan "add auto layout" on `host`, whose current children are `children` in
 * structural order. Pure: the product commit and the workspace preview both
 * apply this one plan, so what the preview shows is what the commit writes.
 *
 * The layout is inferred from the children's boxes in the host's own space
 * (`inferCurrentLayoutFromBounds`, which states the nothing-moves rule), the
 * host's box being `0, 0, width, height`. Children are re-ordered into
 * on-screen order, because a flow places them by structural order: keeping
 * layer order would swap children that are layered differently from how they
 * sit. Re-ordering cannot change what is visible, since flow children never
 * overlap along the flow axis once laid out.
 */
export function planAutoLayoutCreation(
  host: BaseNode,
  children: readonly BaseNode[],
  overrides?: Partial<FlexLayout>,
): AutoLayoutCreationPlan {
  const childLayouts = new Map<string, FlexItemLayout>();
  const absolute = hasComponent(host, 'componentSet')
    ? overlappingVariants(children)
    : new Set<string>();
  for (const child of children) {
    if (!absolute.has(child.id)) continue;
    childLayouts.set(child.id, {
      ...(child.components.layoutChild ?? DEFAULT_FLEX_ITEM_LAYOUT),
      participation: 'absolute',
    });
  }
  const flow = children.filter(
    (child) => isCurrentFlexFlowChild(child) && !absolute.has(child.id),
  );
  const boxes = new Map(
    flow.map((child) => [
      child.id,
      resolveTransformedFlowReservation(child.components.transform),
    ]),
  );
  const { width, height } = host.components.transform;
  const inferred = inferCurrentLayoutFromBounds(
    flow.map((child) => boxes.get(child.id)!),
    { x: 0, y: 0, width, height },
    overrides?.direction,
  );
  const layout = mergeFlexLayout(inferred, overrides);

  const ordered = sortByPrimaryAxis(
    flow,
    (child) => boxes.get(child.id)!,
    layout.direction,
  );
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
