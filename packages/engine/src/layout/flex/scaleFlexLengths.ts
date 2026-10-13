import type { FlexItemLayout, FlexLayout } from './types';

function assertScaleFactor(factor: number): void {
  if (!Number.isFinite(factor) || factor <= 0) {
    throw new RangeError(
      'Flex length scale factor must be positive and finite',
    );
  }
}

/** Scale authored physical lengths without changing any layout mode. */
export function scaleFlexLayoutLengths(
  layout: FlexLayout,
  factor: number,
): FlexLayout {
  assertScaleFactor(factor);
  return {
    ...layout,
    distribution: {
      ...layout.distribution,
      gap: layout.distribution.gap * factor,
    },
    counterAxis: {
      ...layout.counterAxis,
      ...(layout.counterAxis.gap !== undefined && {
        gap: layout.counterAxis.gap * factor,
      }),
    },
    padding: {
      top: layout.padding.top * factor,
      right: layout.padding.right * factor,
      bottom: layout.padding.bottom * factor,
      left: layout.padding.left * factor,
    },
  };
}

/** Scale authored min/max clamps without changing item sizing or participation. */
export function scaleFlexItemBounds(
  item: FlexItemLayout,
  factor: number,
): FlexItemLayout['bounds'] {
  assertScaleFactor(factor);
  const scaleAxis = (
    axis: FlexItemLayout['bounds']['horizontal'],
  ): FlexItemLayout['bounds']['horizontal'] => ({
    ...(axis.min !== undefined && { min: axis.min * factor }),
    ...(axis.max !== undefined && { max: axis.max * factor }),
  });
  return {
    horizontal: scaleAxis(item.bounds.horizontal),
    vertical: scaleAxis(item.bounds.vertical),
  };
}

/** Scale the authored wrap threshold independently from derived item geometry. */
export function scaleFlexItemWrapBasis(
  item: FlexItemLayout,
  factor: number,
): number | undefined {
  assertScaleFactor(factor);
  return item.wrapBasis === undefined ? undefined : item.wrapBasis * factor;
}
