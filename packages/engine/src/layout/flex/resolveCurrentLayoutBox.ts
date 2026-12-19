import type { Paint, Stroke } from '@repo/paint';
import { SIDE_KEYS, sideValueAt } from '@repo/shared';
import type { BaseNode } from '../../nodes/types';
import {
  MAX_FLEX_MAGNITUDE,
  type CurrentLayoutBox,
  type FlexSideInsets,
} from './types';

const ZERO_INSETS: Readonly<FlexSideInsets> = {
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
};

function finiteLength(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const bounded = Math.max(
    -MAX_FLEX_MAGNITUDE,
    Math.min(MAX_FLEX_MAGNITUDE, value),
  );
  return Object.is(bounded, -0) ? 0 : bounded;
}

function finiteAggregate(...values: readonly number[]): number {
  const total = values.reduce((sum, value) => sum + value, 0);
  return Number.isFinite(total) ? (Object.is(total, -0) ? 0 : total) : 0;
}

function paintHasMaterial(paint: Paint): boolean {
  if (paint.type === 'solid') return paint.color.a > 0;
  if (paint.type === 'image') return true;
  // A program paint has no stops to inspect; it always paints.
  if (paint.type === 'program') return true;
  return paint.stops.some(({ color }) => color.a > 0);
}

function strokeParticipates(stroke: Stroke): boolean {
  return (
    stroke.visible &&
    stroke.opacity > 0 &&
    stroke.position === 'inside' &&
    paintHasMaterial(stroke.paint)
  );
}

export function resolveLayoutStroke(
  node: BaseNode,
  included: boolean,
): Readonly<FlexSideInsets> {
  if (!included) return ZERO_INSETS;
  const resolved: Record<(typeof SIDE_KEYS)[number], number> = {
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  };
  for (const stroke of node.components.strokes?.strokes ?? []) {
    if (!strokeParticipates(stroke)) continue;
    for (const side of SIDE_KEYS) {
      resolved[side] = Math.max(
        resolved[side],
        Math.max(0, finiteLength(sideValueAt(stroke.weight, side))),
      );
    }
  }
  return resolved;
}

/** Build one bounded layout-box value from already resolved authored fields. */
export function resolveCurrentLayoutBoxValues(
  paddingValue: Readonly<FlexSideInsets>,
  layoutStrokeValue: Readonly<FlexSideInsets>,
  strokesIncludedInLayout: boolean,
): CurrentLayoutBox {
  const padding = {
    top: finiteLength(paddingValue.top),
    right: finiteLength(paddingValue.right),
    bottom: finiteLength(paddingValue.bottom),
    left: finiteLength(paddingValue.left),
  };
  const layoutStroke = strokesIncludedInLayout
    ? {
        top: Math.max(0, finiteLength(layoutStrokeValue.top)),
        right: Math.max(0, finiteLength(layoutStrokeValue.right)),
        bottom: Math.max(0, finiteLength(layoutStrokeValue.bottom)),
        left: Math.max(0, finiteLength(layoutStrokeValue.left)),
      }
    : ZERO_INSETS;
  const contentInsets = {
    top: finiteAggregate(padding.top, layoutStroke.top),
    right: finiteAggregate(padding.right, layoutStroke.right),
    bottom: finiteAggregate(padding.bottom, layoutStroke.bottom),
    left: finiteAggregate(padding.left, layoutStroke.left),
  };
  return {
    padding,
    layoutStroke,
    contentInsets,
    hardMinimum: {
      width: Math.max(
        0,
        finiteAggregate(contentInsets.left, contentInsets.right),
      ),
      height: Math.max(
        0,
        finiteAggregate(contentInsets.top, contentInsets.bottom),
      ),
    },
  };
}

/**
 * Resolve the current node-local layout box. Paint cardinality never adds
 * widths: each physical edge is the widest material participating Inside
 * stroke, while Center/Outside/transparent strokes remain paint-only.
 */
export function resolveCurrentLayoutBox(
  node: BaseNode,
): CurrentLayoutBox | null {
  const layout = node.components.children?.flexLayout;
  if (!layout) return null;
  const layoutStroke = resolveLayoutStroke(
    node,
    layout.strokesIncludedInLayout,
  );
  return resolveCurrentLayoutBoxValues(
    layout.padding,
    layoutStroke,
    layout.strokesIncludedInLayout,
  );
}
