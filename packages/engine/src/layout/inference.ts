import type { Bounds } from '../geometry/types';
import { DEFAULT_FLEX_LAYOUT } from './defaults';
import type { FlexAlignment, FlexDirection, FlexLayout } from './flex/types';

/**
 * Inferring auto layout from boxes that are already placed ("add auto layout",
 * Shift+A). The rule the whole module serves: NOTHING VISIBLY MOVES whenever
 * a packed flow can reproduce the arrangement, and otherwise the least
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
 *   moves only by how far its own spacing differed from the mean. A regular,
 *   aligned overlap (such as a row of avatars) uses its signed gap.
 * - PADDING is measured per side from the content's real insets, each side
 *   clamped to ≥ 0 on its own, so a child overflowing one side never zeroes
 *   the opposite one. Hug needs both insets. A fixed axis can use alignment
 *   to preserve free space for future children.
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
  if (alongX === 0) {
    const extent = unionOf(bounds);
    return extent.height > extent.width ? 'vertical' : 'horizontal';
  }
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

/** Preserve an exact overlap only if both edges advance, never for a stack
 * of coincident layers, containment or an unrelated intersecting pair. */
function inferredGap(sorted: readonly Bounds[], axis: Axis): number {
  if (sorted.length === 1) return DEFAULT_FLEX_LAYOUT.distribution.gap;
  let total = 0;
  let count = 0;
  let overlap: number | undefined;
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1]!;
    const current = sorted[index]!;
    const advance = start(current, axis) - start(previous, axis);
    const gap = advance - size(previous, axis);
    if (gap >= 0) {
      total += gap;
      count += 1;
    } else if (
      advance <= 0 ||
      size(current, axis) + gap <= 0 ||
      (overlap !== undefined && Math.abs(gap - overlap) > 1e-6)
    ) {
      overlap = 0;
    } else {
      overlap = gap;
    }
  }
  if (count) return total / count;
  return commonAlignment(sorted, other(axis)) ? (overlap ?? 0) : 0;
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

/** On a fixed axis the unused part of a screen should still be available
 * for Fill, resizing and insertion. Mirror the nearer inset when alignment
 * permits it. Different cross sizes can already require a specific edge. */
function placeAxis(
  before: number,
  extent: number,
  content: number,
  fixed: boolean,
  required?: FlexAlignment,
) {
  const after = Math.max(0, extent - before - content);
  if (!fixed) return { before, after, alignment: required ?? 'start' };
  if (before + content > extent)
    return {
      before: Math.min(before, extent),
      after: 0,
      alignment: 'start' as const,
    };
  const alignment =
    required ??
    (before === after ? 'center' : before < after ? 'start' : 'end');
  return {
    before: alignment === 'end' ? Math.min(before, after) : before,
    after: alignment === 'start' ? Math.min(before, after) : after,
    alignment,
  };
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
  options: {
    source?: 'frame' | 'selection';
    sizing?: FlexLayout['sizing'];
    distribution?: FlexLayout['distribution'];
  } = {},
): FlexLayout {
  const frame = options.source ? options.source === 'frame' : !!container;
  if (bounds.length === 0) {
    return {
      ...DEFAULT_FLEX_LAYOUT,
      direction: preferredDirection ?? 'horizontal',
      sizing:
        options.sizing ??
        (frame
          ? { horizontal: 'fixed', vertical: 'fixed' }
          : { ...DEFAULT_FLEX_LAYOUT.sizing }),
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
  const crossFit = crossPlacement(bounds, cross, start(box, cross));

  // A pair aligned to opposite edges can absorb extra width as space
  // between. Keep a close pair packed and honour explicit sizing / spacing.
  const balanced = (axis: Axis, inset: number, content: number) =>
    Math.abs(size(box, axis) - content - 2 * inset) < EDGE_TOLERANCE;
  const balancedMain = balanced(main, mainPadStart, mainContent);
  const balancedCross = balanced(cross, crossFit.padStart, crossFit.extent);
  const between = options.distribution
    ? options.distribution.mode !== 'packed'
    : direction === 'horizontal' &&
      sorted.length === 2 &&
      options.sizing?.horizontal !== 'hug' &&
      (!frame || balancedMain) &&
      gap >= Math.min(sorted[0]!.width, sorted[1]!.width);
  // A column needs a width for its content. A packed row hugs its width.
  // Keep the authored size of a frame where a single child or unequal
  // insets leave no evidence that the axis should grow with the children.
  const keepSize = (axis: Axis) =>
    frame &&
    (bounds.length === 1 || !(axis === main ? balancedMain : balancedCross));
  const sizing: FlexLayout['sizing'] = options.sizing ?? {
    horizontal:
      (direction === 'vertical' && bounds.length > 1) ||
      (direction === 'horizontal' && between) ||
      keepSize('horizontal')
        ? 'fixed'
        : 'hug',
    vertical:
      (direction === 'vertical' && between) || keepSize('vertical')
        ? 'fixed'
        : 'hug',
  };
  const primary = placeAxis(
    mainPadStart,
    size(box, main),
    mainContent,
    sizing[main] === 'fixed',
  );
  const secondary = placeAxis(
    crossFit.padStart,
    size(box, cross),
    crossFit.extent,
    sizing[cross] === 'fixed',
    // Equal-width rows with equal insets have a shared leading edge.
    // Centring them would move that edge as soon as the column is resized.
    !(balancedCross && bounds.length > 1) &&
      bounds.every((b) => size(b, cross) === crossFit.extent)
      ? undefined
      : crossFit.alignment,
  );
  const [x, y] =
    direction === 'horizontal' ? [primary, secondary] : [secondary, primary];
  return {
    ...DEFAULT_FLEX_LAYOUT,
    direction,
    sizing: { ...sizing },
    alignment: { horizontal: x.alignment, vertical: y.alignment },
    distribution: options.distribution ?? {
      mode: between ? 'between' : 'packed',
      gap,
    },
    counterAxis: { mode: 'auto' },
    padding: { left: x.before, right: x.after, top: y.before, bottom: y.after },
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
