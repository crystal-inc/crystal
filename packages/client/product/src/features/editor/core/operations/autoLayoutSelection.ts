import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  getNodeAutoLayout,
  type FlexAlignment,
  type FlexCounterAxisMode,
  type FlexDirection,
  type FlexDistribution,
  type FlexItemLayout,
  type FlexItemSizing,
  type FlexLayout,
  type FlexStacking,
} from '@repo/engine/layout';
import type { BaseNode } from '@repo/engine/nodes';
import { reduceToMixed, type WithMixed } from '../utils/mixed';

export interface AutoLayoutSelectionValues {
  readonly direction: WithMixed<FlexDirection>;
  readonly horizontalAlignment: WithMixed<FlexAlignment>;
  readonly verticalAlignment: WithMixed<FlexAlignment>;
  readonly distribution: WithMixed<FlexDistribution>;
  /** `auto` when the frame spaces by distribution, whichever mode it uses. */
  readonly gapMode: WithMixed<FlexGapMode>;
  readonly paddingTop: WithMixed<number>;
  readonly paddingRight: WithMixed<number>;
  readonly paddingBottom: WithMixed<number>;
  readonly paddingLeft: WithMixed<number>;
  readonly gap: WithMixed<number>;
  readonly strokesIncludedInLayout: WithMixed<boolean>;
  readonly stacking: WithMixed<FlexStacking>;
  readonly widthSizing: WithMixed<FlexLayout['sizing']['horizontal']>;
  readonly heightSizing: WithMixed<FlexLayout['sizing']['vertical']>;
  readonly wrap: WithMixed<boolean>;
  readonly hasCounterAxis: boolean;
  readonly counterAxisSpacing: WithMixed<number | undefined>;
  readonly counterAxisLinkedGap: WithMixed<number>;
  readonly counterAxisMode: WithMixed<FlexCounterAxisMode>;
}

export type FlexGapMode = 'fixed' | 'auto';

export interface AutoLayoutSelectionState {
  readonly hasAutoLayout: boolean;
  readonly hasNoAutoLayout: boolean;
  readonly layout: AutoLayoutSelectionValues | null;
}

function common<T>(values: readonly T[]): WithMixed<T> {
  return reduceToMixed(values, values[0]!);
}

export function isCounterAxisLayout(layout: FlexLayout): boolean {
  return layout.direction === 'horizontal' && layout.wrap === true;
}

export function reduceAutoLayoutSelection(
  nodes: readonly BaseNode[],
): AutoLayoutSelectionState {
  const layouts = nodes.map((node) => getNodeAutoLayout(node));
  const hasAutoLayout = layouts.length > 0 && layouts.every(Boolean);
  const hasNoAutoLayout =
    layouts.length > 0 && layouts.every((value) => !value);
  if (!hasAutoLayout) return { hasAutoLayout, hasNoAutoLayout, layout: null };

  const complete = layouts as FlexLayout[];
  const counter = complete.filter(isCounterAxisLayout);
  const counterSource = counter.length > 0 ? counter : complete;
  return {
    hasAutoLayout,
    hasNoAutoLayout,
    layout: {
      direction: common(complete.map((value) => value.direction)),
      horizontalAlignment: common(
        complete.map((value) => value.alignment.horizontal),
      ),
      verticalAlignment: common(
        complete.map((value) => value.alignment.vertical),
      ),
      distribution: common(complete.map((value) => value.distribution.mode)),
      gapMode: common(
        complete.map(
          (value): FlexGapMode =>
            value.distribution.mode === 'packed' ? 'fixed' : 'auto',
        ),
      ),
      paddingTop: common(complete.map((value) => value.padding.top)),
      paddingRight: common(complete.map((value) => value.padding.right)),
      paddingBottom: common(complete.map((value) => value.padding.bottom)),
      paddingLeft: common(complete.map((value) => value.padding.left)),
      gap: common(complete.map((value) => value.distribution.gap)),
      strokesIncludedInLayout: common(
        complete.map((value) => value.strokesIncludedInLayout),
      ),
      stacking: common(complete.map((value) => value.stacking)),
      widthSizing: common(complete.map((value) => value.sizing.horizontal)),
      heightSizing: common(complete.map((value) => value.sizing.vertical)),
      wrap: common(complete.map((value) => value.wrap)),
      hasCounterAxis: counter.length > 0,
      counterAxisSpacing: common(
        counterSource.map((value) => value.counterAxis.gap),
      ),
      counterAxisLinkedGap: common(
        counterSource.map((value) => value.distribution.gap),
      ),
      counterAxisMode: common(
        counterSource.map((value) => value.counterAxis.mode),
      ),
    },
  };
}

/** A selection's min/max size clamps, wherever the node sits. */
export interface SizeLimitSelectionValues {
  readonly minWidth: WithMixed<number | undefined>;
  readonly maxWidth: WithMixed<number | undefined>;
  readonly minHeight: WithMixed<number | undefined>;
  readonly maxHeight: WithMixed<number | undefined>;
}

export interface LayoutChildSelectionValues extends SizeLimitSelectionValues {
  readonly widthSizing: WithMixed<FlexItemSizing>;
  readonly heightSizing: WithMixed<FlexItemSizing>;
  readonly participation: WithMixed<FlexItemLayout['participation']>;
}

function itemLayouts(nodes: readonly BaseNode[]): FlexItemLayout[] {
  return nodes.map(
    (node) => node.components.layoutChild ?? DEFAULT_FLEX_ITEM_LAYOUT,
  );
}

function reduceBounds(
  configs: readonly FlexItemLayout[],
): SizeLimitSelectionValues {
  return {
    minWidth: common(configs.map((value) => value.bounds.horizontal.min)),
    maxWidth: common(configs.map((value) => value.bounds.horizontal.max)),
    minHeight: common(configs.map((value) => value.bounds.vertical.min)),
    maxHeight: common(configs.map((value) => value.bounds.vertical.max)),
  };
}

/** The clamps an auto layout frame carries for its own size (Figma offers
 *  min/max on the frame itself, not only on its children). */
export function reduceSizeLimitSelection(
  nodes: readonly BaseNode[],
): SizeLimitSelectionValues | null {
  return nodes.length === 0 ? null : reduceBounds(itemLayouts(nodes));
}

export interface LayoutChildSelectionState {
  readonly isInsideAutoLayout: boolean;
  readonly values: LayoutChildSelectionValues | null;
  readonly widthFillUnavailable: boolean;
  readonly heightFillUnavailable: boolean;
}

export function reduceLayoutChildSelection(
  nodes: readonly BaseNode[],
  parentLayouts: readonly (FlexLayout | null)[],
): LayoutChildSelectionState {
  const isInsideAutoLayout =
    nodes.length > 0 && parentLayouts.every((layout) => layout !== null);
  if (!isInsideAutoLayout) {
    return {
      isInsideAutoLayout,
      values: null,
      widthFillUnavailable: false,
      heightFillUnavailable: false,
    };
  }
  const configs = itemLayouts(nodes);
  return {
    isInsideAutoLayout,
    values: {
      widthSizing: common(configs.map((value) => value.sizing.horizontal)),
      heightSizing: common(configs.map((value) => value.sizing.vertical)),
      participation: common(configs.map((value) => value.participation)),
      ...reduceBounds(configs),
    },
    widthFillUnavailable: false,
    heightFillUnavailable: parentLayouts.some(
      (layout) => layout?.direction === 'horizontal' && layout.wrap === true,
    ),
  };
}
