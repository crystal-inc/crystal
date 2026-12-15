import type { Bounds } from '../geometry/types';
import { DEFAULT_FLEX_LAYOUT } from './defaults';
import type { FlexAlignment, FlexDirection, FlexLayout } from './flex/types';

/**
 * Inferring auto layout from boxes that are already placed ("add auto layout",
 * Shift+A). The rule the whole module serves: NOTHING VISIBLY MOVES whenever
 * a packed, Hug flow can reproduce the arrangement, and otherwise the least
 * that has to.
 *
 * - DIRECTION follows the arrangement: the axis along which the boxes' extents
 *   do not overlap is the flow axis (a column of items of different widths is
 *   vertical even with no shared edge). Ties fall back to a shared edge.
 * - ORDER is on-screen order along that axis (`sortByPrimaryAxis`), never
 *   layer order, so children do not swap places.
 * - GAP is the mean of the non-negative spacings between neighbours. Equal
 *   spacing therefore reproduces exactly; uneven spacing keeps the first and
 *   last child and the frame's size where they are, and each interior child
 *   moves only by how far its own spacing differed from the mean. Overlapping
 *   neighbours cannot be expressed by a packed flow: they are separated by the
 *   same gap and the frame grows by exactly that.
 * - PADDING is measured per side from the content's real insets, each side
 *   clamped to ≥ 0 on its own, so a child overflowing one side never zeroes
 *   the opposite one. The end padding on each axis is what keeps the frame at
 *   its current size; it only shrinks (to 0) when the reflowed content needs
 *   the room, so the frame grows only by what overlapping or overflowing
 *   content needs.
 * - CROSS ALIGNMENT is whichever of start / center / end moves the children
 *   least; the largest child keeps its cross position.
 */

const EDGE_TOLERANCE = 0.5;

type Axis = 'horizontal' | 'vertical';

function start(box: Bounds, axis: Axis): number {
  return axis === 'horizontal' ? box.x : box.y;
}
function size(box: Bounds, axis: Axis): number {
  return axis === 'horizontal' ? box.width : box.height;
}
function other(axis: Axis): Axis {
  return axis === 'horizontal' ? 'vertical' : 'horizontal';
}

/** How many boxes overlap an earlier one along `axis` (sorted sweep). */
function overlapsAlong(bounds: readonly Bounds[], axis: Axis): number {
  const sorted = [...bounds].sort((a, b) => start(a, axis) - start(b, axis));
  let reach = -Infinity;
  let overlaps = 0;
  for (const box of sorted) {
    if (start(box, axis) < reach - 1e-6) overlaps += 1;
    reach = Math.max(reach, start(box, axis) + size(box, axis));
  }
  return overlaps;
}

function inferredDirection(
  bounds: readonly Bounds[],
  preferredDirection?: FlexDirection,
): FlexDirection {
  if (preferredDirection) return preferredDirection;
  if (bounds.length < 2) return 'horizontal';
  const alongX = overlapsAlong(bounds, 'horizontal');
  const alongY = overlapsAlong(bounds, 'vertical');
  if (alongY < alongX) return 'vertical';
  if (alongX < alongY) return 'horizontal';
  const row = commonAlignment(bounds, 'vertical') !== null;
  const column = commonAlignment(bounds, 'horizontal') !== null;
  return column && !row ? 'vertical' : 'horizontal';
}

/** A shared edge or center along `axis`, within half a pixel. */
function commonAlignment(
  bounds: readonly Bounds[],
  axis: Axis,
): FlexAlignment | null {
  if (bounds.length < 2) return 'start';
  for (const [alignment, fraction] of [
    ['start', 0],
    ['center', 0.5],
    ['end', 1],
  ] as const) {
    const anchor = start(bounds[0]!, axis) + size(bounds[0]!, axis) * fraction;
    if (
      bounds.every(
        (box) =>
          Math.abs(start(box, axis) + size(box, axis) * fraction - anchor) <
          EDGE_TOLERANCE,
      )
    )
      return alignment;
  }
  return null;
}

/** Mean of the non-negative neighbour spacings along the flow, in flow order. */
function inferredGap(sorted: readonly Bounds[], axis: Axis): number {
  if (sorted.length === 1) return DEFAULT_FLEX_LAYOUT.distribution.gap;
  let total = 0;
  let count = 0;
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1]!;
    const gap =
      start(sorted[index]!, axis) -
      (start(previous, axis) + size(previous, axis));
    if (gap >= 0) {
      total += gap;
      count += 1;
    }
  }
  return count === 0 ? 0 : total / count;
}

/**
 * Cross-axis placement: the alignment that moves the children least, and the
 * start padding that keeps the largest child where it is.
 */
function crossPlacement(
  bounds: readonly Bounds[],
  axis: Axis,
  containerStart: number,
): { alignment: FlexAlignment; padStart: number; extent: number } {
  const extent = Math.max(...bounds.map((box) => size(box, axis)));
  const largest = bounds.find((box) => size(box, axis) === extent)!;
  const padStart = Math.max(0, start(largest, axis) - containerStart);
  const lane = containerStart + padStart;
  let best: { alignment: FlexAlignment; deviation: number } | null = null;
  for (const [alignment, fraction] of [
    ['start', 0],
    ['center', 0.5],
    ['end', 1],
  ] as const) {
    let deviation = 0;
    for (const box of bounds) {
      const placed = lane + (extent - size(box, axis)) * fraction;
      deviation = Math.max(deviation, Math.abs(placed - start(box, axis)));
    }
    if (!best || deviation < best.deviation - 1e-9)
      best = { alignment, deviation };
  }
  return { alignment: best!.alignment, padStart, extent };
}

/**
 * Infer the Flex configuration for create/re-enable operations.
 *
 * `bounds` are the flow children's boxes and `container` the host's box, both
 * in the host's local space. Without a container (a new wrapper around the
 * selection) the union of the boxes is the container.
 */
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
  const main: Axis = direction;
  const cross = other(main);
  const box = container ?? unionOf(bounds);
  const sorted = sortByPrimaryAxis(bounds, (b) => b, direction);
  const gap = inferredGap(sorted, main);

  const mainPadStart = Math.max(0, start(sorted[0]!, main) - start(box, main));
  const mainContent =
    sorted.reduce((sum, b) => sum + size(b, main), 0) +
    gap * (sorted.length - 1);
  const mainPadEnd = Math.max(0, size(box, main) - mainPadStart - mainContent);

  const crossFit = crossPlacement(bounds, cross, start(box, cross));
  const crossPadEnd = Math.max(
    0,
    size(box, cross) - crossFit.padStart - crossFit.extent,
  );

  const horizontal = direction === 'horizontal';
  return {
    ...DEFAULT_FLEX_LAYOUT,
    direction,
    sizing: { horizontal: 'hug', vertical: 'hug' },
    alignment: horizontal
      ? { horizontal: 'start', vertical: crossFit.alignment }
      : { horizontal: crossFit.alignment, vertical: 'start' },
    distribution: { mode: 'packed', gap },
    counterAxis: { mode: 'auto' },
    padding: horizontal
      ? {
          left: mainPadStart,
          right: mainPadEnd,
          top: crossFit.padStart,
          bottom: crossPadEnd,
        }
      : {
          top: mainPadStart,
          bottom: mainPadEnd,
          left: crossFit.padStart,
          right: crossPadEnd,
        },
  };
}

function unionOf(bounds: readonly Bounds[]): Bounds {
  const minX = Math.min(...bounds.map((b) => b.x));
  const minY = Math.min(...bounds.map((b) => b.y));
  const maxX = Math.max(...bounds.map((b) => b.x + b.width));
  const maxY = Math.max(...bounds.map((b) => b.y + b.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** On-screen order along the flow axis; ties keep their incoming order. */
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
