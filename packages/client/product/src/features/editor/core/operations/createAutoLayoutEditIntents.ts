import {
  DEFAULT_FLEX_LAYOUT,
  containerHugFixesFillChildren,
  isCurrentFlexFlowChild,
  type FlexLayout,
  type PhysicalAlignment,
} from '@repo/engine/layout';
import type { BaseNode } from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  type LayoutPropertyTarget,
  type LayoutEditIntent,
} from '@repo/engine/operations';
import { nodeSceneTarget, type ResolvedSceneTarget } from '@repo/engine/scene';
import { AUTO_LAYOUT_PROPERTY_TARGETS } from './autoLayoutPropertyTargets';
import { createLayoutChildSizingIntent } from './createLayoutChildEditIntents';

export interface FlexLayoutEdit {
  readonly direction?: FlexLayout['direction'];
  readonly sizing?: Partial<FlexLayout['sizing']>;
  readonly alignment?: Partial<FlexLayout['alignment']>;
  readonly distribution?: Partial<FlexLayout['distribution']>;
  readonly wrap?: boolean;
  readonly counterAxis?: Partial<FlexLayout['counterAxis']>;
  readonly stacking?: FlexLayout['stacking'];
  readonly padding?: Partial<FlexLayout['padding']>;
  readonly strokesIncludedInLayout?: boolean;
}

function materializeGap(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const rounded =
    Math.abs(value) === 0.005 ? 0 : Number.parseFloat(value.toFixed(2));
  return Object.is(rounded, -0) ? 0 : rounded;
}

function materializePadding(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const clamped = Math.max(0, value);
  return Object.is(clamped, -0) ? 0 : clamped;
}

function applyFlexEdit(
  current: FlexLayout,
  edit: FlexLayoutEdit,
  flowChildren: readonly BaseNode[],
): FlexLayout | null {
  const distributionGap = edit.distribution?.gap;
  const gap =
    distributionGap === undefined ? undefined : materializeGap(distributionGap);
  if (gap === null) return null;
  const counterGap = edit.counterAxis?.gap;
  const materializedCounterGap =
    counterGap === undefined ? undefined : materializeGap(counterGap);
  if (materializedCounterGap === null) return null;

  const padding: Partial<FlexLayout['padding']> = {};
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    const authored = edit.padding?.[side];
    if (authored === undefined) continue;
    const value = materializePadding(authored);
    if (value === null) return null;
    padding[side] = value;
  }

  const direction = edit.direction ?? current.direction;
  const switchesToVertical =
    current.direction === 'horizontal' && edit.direction === 'vertical';
  const disablesHorizontalWrap = switchesToVertical && current.wrap === true;
  const wrap = direction === 'horizontal' && (edit.wrap ?? current.wrap);
  const requestedDistribution = edit.distribution?.mode;
  const authoredSizing = { ...current.sizing, ...edit.sizing };
  // A Hug row has no line break point. Use the width already on canvas.
  if (edit.wrap && direction === 'horizontal' && !edit.sizing?.horizontal)
    authoredSizing.horizontal = 'fixed';
  // A sibling can supply a cross-axis extent for Fill under Hug. Once
  // that axis becomes the flow axis the parent must supply the extent.
  const turning = direction !== current.direction;
  if (
    turning &&
    edit.sizing?.[direction] === undefined &&
    flowChildren.some(
      (child) => child.components.layoutChild?.sizing[direction] === 'fill',
    )
  ) {
    authoredSizing[direction] = 'fixed';
  }
  // Switching flow can put Auto spacing on a Hug axis. Like choosing Hug
  // directly, keep that physical axis and fall back to the stored gap.
  const requestedMainSizing =
    edit.sizing?.[direction] ??
    (turning ? authoredSizing[direction] : undefined);
  const distributionMode =
    requestedMainSizing === 'hug' && requestedDistribution === undefined
      ? 'packed'
      : requestedDistribution;
  if (
    requestedDistribution !== undefined &&
    requestedDistribution !== 'packed' &&
    authoredSizing[direction] === 'hug' &&
    flowChildren.length > 0
  ) {
    authoredSizing[direction] = 'fixed';
  }
  // Auto spacing needs a definite extent between rows too. Choosing Hug
  // instead restores the last numeric (or linked) row gap in the same edit.
  const counterAxis: FlexLayout['counterAxis'] = disablesHorizontalWrap
    ? { mode: 'auto' }
    : { ...current.counterAxis, ...edit.counterAxis };
  if (materializedCounterGap !== undefined) {
    counterAxis.gap = materializedCounterGap;
    counterAxis.mode = edit.counterAxis?.mode ?? 'auto';
  }
  if (wrap && counterAxis.mode === 'space-between') {
    if (edit.sizing?.vertical === 'hug') counterAxis.mode = 'auto';
    else if ((edit.counterAxis?.mode || edit.wrap) && flowChildren.length > 0)
      authoredSizing.vertical = 'fixed';
  }
  return {
    ...current,
    ...edit,
    direction,
    sizing: authoredSizing,
    alignment: {
      ...current.alignment,
      ...(switchesToVertical && current.alignment.vertical === 'baseline'
        ? { vertical: 'center' as const }
        : {}),
      ...edit.alignment,
    } as PhysicalAlignment,
    distribution: {
      ...current.distribution,
      ...edit.distribution,
      ...(disablesHorizontalWrap && edit.distribution?.gap === undefined
        ? { gap: current.counterAxis.gap ?? current.distribution.gap }
        : {}),
      ...(distributionMode === undefined ? {} : { mode: distributionMode }),
      ...(gap === undefined ? {} : { gap }),
      ...(gap !== undefined && edit.distribution?.mode === undefined
        ? { mode: 'packed' as const }
        : {}),
    },
    padding: { ...current.padding, ...padding },
    wrap,
    counterAxis,
    stacking: edit.stacking ?? current.stacking,
  };
}

function sourceBindingsFor(edit: FlexLayoutEdit) {
  const targets: Array<
    | { kind: 'layout'; field: 'gap' | 'counterAxisSpacing' }
    | {
        kind: 'layout';
        field: 'paddingTop' | 'paddingRight' | 'paddingBottom' | 'paddingLeft';
      }
  > = [];
  if (edit.distribution?.gap !== undefined)
    targets.push({ kind: 'layout', field: 'gap' });
  if (edit.counterAxis && 'gap' in edit.counterAxis)
    targets.push({ kind: 'layout', field: 'counterAxisSpacing' });
  for (const [side, field] of [
    ['top', 'paddingTop'],
    ['right', 'paddingRight'],
    ['bottom', 'paddingBottom'],
    ['left', 'paddingLeft'],
  ] as const) {
    if (edit.padding?.[side] !== undefined)
      targets.push({ kind: 'layout', field });
  }
  return targets;
}

function changedFlexLeafIntents(
  target: ResolvedSceneTarget['target'],
  current: FlexLayout,
  next: FlexLayout,
): LayoutEditIntent[] {
  const intents: LayoutEditIntent[] = [];
  const set = (
    property: LayoutPropertyTarget,
    currentValue: unknown,
    nextValue: unknown,
  ) => {
    if (Object.is(currentValue, nextValue)) return;
    intents.push(
      createSetPropertyIntent(
        target,
        property,
        nextValue as never,
      ) as LayoutEditIntent,
    );
  };
  const leaf = AUTO_LAYOUT_PROPERTY_TARGETS.flexLayoutLeaf;
  set(leaf.direction, current.direction, next.direction);
  for (const axis of ['horizontal', 'vertical'] as const) {
    set(leaf.sizing[axis], current.sizing[axis], next.sizing[axis]);
    set(leaf.alignment[axis], current.alignment[axis], next.alignment[axis]);
  }
  set(
    leaf.distribution.mode,
    current.distribution.mode,
    next.distribution.mode,
  );
  set(leaf.distribution.gap, current.distribution.gap, next.distribution.gap);
  set(leaf.wrap, current.wrap, next.wrap);
  set(leaf.counterAxis.mode, current.counterAxis.mode, next.counterAxis.mode);
  set(leaf.counterAxis.gap, current.counterAxis.gap, next.counterAxis.gap);
  set(leaf.stacking, current.stacking, next.stacking);
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    set(leaf.padding[side], current.padding[side], next.padding[side]);
  }
  set(
    leaf.strokesIncludedInLayout,
    current.strokesIncludedInLayout,
    next.strokesIncludedInLayout,
  );
  return intents;
}

/** Apply one semantic edit directly to the sole current Flex scene contract. */
export function createAutoLayoutEditIntents(
  targets: readonly ResolvedSceneTarget[],
  edit: FlexLayoutEdit,
  directChildren: (target: ResolvedSceneTarget) => readonly BaseNode[],
): LayoutEditIntent[] {
  const batch: LayoutEditIntent[] = [];
  for (const resolvedTarget of targets) {
    const children = directChildren(resolvedTarget);
    const flowChildren = children.filter(isCurrentFlexFlowChild);
    const current =
      resolvedTarget.node.components.children?.flexLayout ??
      DEFAULT_FLEX_LAYOUT;
    const next = applyFlexEdit(current, edit, flowChildren);
    if (!next) continue;
    const authored = resolvedTarget.node.components.children?.flexLayout;
    batch.push(
      ...(authored == null
        ? [
            createSetPropertyIntent(
              resolvedTarget.target,
              AUTO_LAYOUT_PROPERTY_TARGETS.flexLayout,
              next,
            ),
          ]
        : changedFlexLeafIntents(resolvedTarget.target, authored, next)),
    );
    for (const binding of sourceBindingsFor(edit)) {
      batch.push({
        kind: 'clear-binding',
        target: resolvedTarget.target,
        binding,
      });
    }

    if (edit.wrap === true && next.direction === 'horizontal') {
      // Coerce every child, not only currently visible flow children. A hidden
      // or absolute child may later rejoin flow without another authoring edit.
      for (const child of children) {
        if (child.components.layoutChild?.sizing.vertical !== 'fill') continue;
        batch.push(
          createLayoutChildSizingIntent(
            nodeSceneTarget(child.id),
            child,
            'vertical',
            'fixed',
          ),
        );
      }
    }

    for (const axis of ['horizontal', 'vertical'] as const) {
      if (edit.sizing?.[axis] !== 'hug') continue;
      if (!containerHugFixesFillChildren(next, flowChildren, axis)) continue;
      for (const child of flowChildren) {
        if (child.components.layoutChild?.sizing[axis] !== 'fill') continue;
        batch.push(
          createLayoutChildSizingIntent(
            nodeSceneTarget(child.id),
            child,
            axis,
            'fixed',
          ),
        );
      }
    }
  }
  return batch;
}
