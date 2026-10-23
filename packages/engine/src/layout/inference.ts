import type { Bounds } from '../geometry/types';
import { DEFAULT_FLEX_LAYOUT } from './defaults';
import type { FlexDirection, FlexLayout } from './flex/types';

function inferredDirection(
  bounds: readonly Bounds[],
  preferredDirection?: FlexDirection,
): FlexDirection {
  if (preferredDirection) return preferredDirection;
  if (bounds.length < 2) return 'horizontal';
  const row = commonAlignment(bounds, 'vertical') !== null;
  const column = commonAlignment(bounds, 'horizontal') !== null;
  return column && !row ? 'vertical' : 'horizontal';
}

/** Recognize a shared edge or center without changing structural child order. */
function commonAlignment(
  bounds: readonly Bounds[],
  axis: FlexDirection,
): 'start' | 'center' | 'end' | null {
  if (bounds.length < 2) return 'start';
  const coordinate = axis === 'horizontal' ? 'x' : 'y';
  const extent = axis === 'horizontal' ? 'width' : 'height';
  for (const [alignment, fraction] of [
    ['start', 0],
    ['center', 0.5],
    ['end', 1],
  ] as const) {
    const anchor = bounds[0]![coordinate] + bounds[0]![extent] * fraction;
    if (
      bounds.every(
        (box) =>
          Math.abs(box[coordinate] + box[extent] * fraction - anchor) < 1e-6,
      )
    )
      return alignment;
  }
  return null;
}

/** Infer the sole current Flex configuration for create/re-enable operations. */
export function inferCurrentLayoutFromBounds(
  bounds: readonly Bounds[],
  container?: Bounds,
  preferredDirection?: FlexDirection,
): FlexLayout {
  if (bounds.length === 0) {
    return {
      ...DEFAULT_FLEX_LAYOUT,
      direction: preferredDirection ?? 'horizontal',
      sizing: { ...DEFAULT_FLEX_LAYOUT.sizing },
      alignment: { ...DEFAULT_FLEX_LAYOUT.alignment },
      distribution: { ...DEFAULT_FLEX_LAYOUT.distribution },
      counterAxis: { ...DEFAULT_FLEX_LAYOUT.counterAxis },
      padding: { ...DEFAULT_FLEX_LAYOUT.padding },
    };
  }
  const direction = inferredDirection(bounds, preferredDirection);
  const sorted = [...bounds].sort((a, b) =>
    direction === 'horizontal' ? a.x - b.x : a.y - b.y,
  );
  let totalGap = 0;
  let gapCount = 0;
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1]!;
    const current = sorted[index]!;
    const gap =
      direction === 'horizontal'
        ? current.x - (previous.x + previous.width)
        : current.y - (previous.y + previous.height);
    if (gap >= 0) {
      totalGap += gap;
      gapCount += 1;
    }
  }
  let horizontalPadding = 0;
  let verticalPadding = 0;
  if (container) {
    const minX = Math.min(...bounds.map((b) => b.x));
    const maxX = Math.max(...bounds.map((b) => b.x + b.width));
    const minY = Math.min(...bounds.map((b) => b.y));
    const maxY = Math.max(...bounds.map((b) => b.y + b.height));
    horizontalPadding = Math.max(
      0,
      Math.min(minX - container.x, container.x + container.width - maxX),
    );
    verticalPadding = Math.max(
      0,
      Math.min(minY - container.y, container.y + container.height - maxY),
    );
  }
  return {
    ...DEFAULT_FLEX_LAYOUT,
    direction,
    sizing: { horizontal: 'hug', vertical: 'hug' },
    alignment: {
      horizontal:
        direction === 'vertical'
          ? (commonAlignment(bounds, 'horizontal') ?? 'start')
          : 'start',
      vertical:
        direction === 'horizontal'
          ? (commonAlignment(bounds, 'vertical') ?? 'start')
          : 'start',
    },
    distribution: {
      mode: 'packed',
      gap: bounds.length === 1 ? 10 : gapCount === 0 ? 0 : totalGap / gapCount,
    },
    counterAxis: { mode: 'auto' },
    padding: {
      top: verticalPadding,
      right: horizontalPadding,
      bottom: verticalPadding,
      left: horizontalPadding,
    },
  };
}

export function sortByPrimaryAxis<T>(
  items: readonly T[],
  getBounds: (item: T) => Bounds,
  direction: FlexDirection,
): T[] {
  return [...items].sort((a, b) => {
    const left = getBounds(a);
    const right = getBounds(b);
    return direction === 'horizontal' ? left.x - right.x : left.y - right.y;
  });
}
