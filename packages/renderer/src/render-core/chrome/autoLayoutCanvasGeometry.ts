import {
  mapAffinePoint,
  type Affine2D,
  type Point,
} from '@repo/engine/geometry';
import {
  resolveCurrentLayoutBox,
  type FlexSideInsets,
} from '@repo/engine/layout';
import type { BaseNode } from '@repo/engine/nodes';
import {
  classifyAutoLayoutLines,
  type AutoLayoutInsertionItem,
  type AutoLayoutInsertionSlot,
} from '../../rendering/helpers/autoLayoutInsertion';

export type AutoLayoutCanvasSegment = readonly [Point, Point];
export type AutoLayoutCanvasQuad = readonly [Point, Point, Point, Point];
export type AutoLayoutGapAxis = 'main' | 'counter';
export type AutoLayoutPaddingSide = keyof FlexSideInsets;

export interface AutoLayoutCanvasInput {
  /** Current effective fields, including preview size/layout/strokes. */
  readonly node: BaseNode;
  /** Full effective frame-to-world affine, including every ancestor. */
  readonly worldAffine: Affine2D;
  /** Visible flow reservations in structural order, in parent-local axes.
   * Exclude hidden/absolute children before projection. For transformed children,
   * supply their reserved AABB, not their untransformed border box. */
  readonly items: readonly AutoLayoutInsertionItem[];
  /** From FlexLayoutResolution.stats.lines.map(line => line.itemCount).
   * Supply for exact Wrap membership, especially with signed overlap. */
  readonly lineItemCounts?: readonly number[];
}

export interface AutoLayoutPaddingHandle {
  readonly id: `padding:${AutoLayoutPaddingSide}`;
  readonly side: AutoLayoutPaddingSide;
  readonly value: number;
  readonly position: Point;
  /** From the participating stroke's inner edge to the content boundary. */
  readonly segment: AutoLayoutCanvasSegment;
}

export interface AutoLayoutPaddingBand {
  readonly id: `padding:${AutoLayoutPaddingSide}`;
  readonly side: AutoLayoutPaddingSide;
  readonly quad: AutoLayoutCanvasQuad;
}

interface AutoLayoutGapIdentity {
  readonly id: `gap:${AutoLayoutGapAxis}:${number}:${number}`;
  readonly axis: AutoLayoutGapAxis;
  /** Main gaps name their row; counter gaps name the preceding row. */
  readonly row: number;
  /** Slot among the supplied flow children, not structural child index. */
  readonly slot: number;
}

export interface AutoLayoutGapHandle extends AutoLayoutGapIdentity {
  readonly value: number | 'Auto';
  readonly position: Point;
  readonly segment: AutoLayoutCanvasSegment;
}

export interface AutoLayoutGapBand extends AutoLayoutGapIdentity {
  readonly quad: AutoLayoutCanvasQuad;
}

export interface AutoLayoutCanvasGeometry {
  readonly contentQuad: AutoLayoutCanvasQuad;
  readonly paddingHandles: readonly AutoLayoutPaddingHandle[];
  readonly paddingBands: readonly AutoLayoutPaddingBand[];
  readonly gapBands: readonly AutoLayoutGapBand[];
  readonly gapHandles: readonly AutoLayoutGapHandle[];
  /** Index by flow slot. Shared seams are the very same segments as gap handles.
   * At a Wrap boundary the canonical slot is the start of the following row. */
  readonly insertionSegments: readonly AutoLayoutCanvasSegment[];
  /** [line][offset 0..items]: a Wrap row's own end slot, after its last item. */
  readonly lineInsertionSegments: readonly (readonly AutoLayoutCanvasSegment[])[];
}

/** Project existing layout geometry only; this never runs a second flex solver. */
export function projectAutoLayoutCanvas(
  input: AutoLayoutCanvasInput,
): AutoLayoutCanvasGeometry | null {
  const { node, worldAffine, items } = input;
  const layout = node.components.children?.flexLayout;
  const box = resolveCurrentLayoutBox(node);
  if (!layout || !box) return null;

  const { width, height } = node.components.transform;
  const { contentInsets: insets, layoutStroke: stroke } = box;
  const left = insets.left;
  const right = Math.max(left, width - insets.right);
  const top = insets.top;
  const bottom = Math.max(top, height - insets.bottom);
  const centerX = (left + right) / 2;
  const centerY = (top + bottom) / 2;
  const point = (x: number, y: number): Point =>
    mapAffinePoint(worldAffine, { x, y });
  const segment = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): AutoLayoutCanvasSegment => [point(x1, y1), point(x2, y2)];
  const quad = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): AutoLayoutCanvasQuad => [
    point(x1, y1),
    point(x2, y1),
    point(x2, y2),
    point(x1, y2),
  ];
  const midpoint = ([a, b]: AutoLayoutCanvasSegment): Point => ({
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  });
  const padding = (
    side: AutoLayoutPaddingSide,
    edge: AutoLayoutCanvasSegment,
  ): AutoLayoutPaddingHandle => ({
    id: `padding:${side}`,
    side,
    value: box.padding[side],
    segment: edge,
    position: midpoint(edge),
  });
  const paddingHandles = [
    padding('top', segment(centerX, stroke.top, centerX, top)),
    padding('right', segment(width - stroke.right, centerY, right, centerY)),
    padding(
      'bottom',
      segment(centerX, height - stroke.bottom, centerX, bottom),
    ),
    padding('left', segment(stroke.left, centerY, left, centerY)),
  ];
  // Partition the inner stroke box so corners are painted once. Clamp the
  // filled areas to that box when authored padding exceeds the frame size.
  const innerRight = Math.max(stroke.left, width - stroke.right);
  const innerBottom = Math.max(stroke.top, height - stroke.bottom);
  const areaLeft = Math.min(innerRight, left);
  const areaRight = Math.min(innerRight, right);
  const areaTop = Math.min(innerBottom, top);
  const areaBottom = Math.min(innerBottom, bottom);
  const paddingBands: AutoLayoutPaddingBand[] = [];
  const paddingBand = (
    side: AutoLayoutPaddingSide,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => {
    if (x2 > x1 && y2 > y1)
      paddingBands.push({
        id: `padding:${side}`,
        side,
        quad: quad(x1, y1, x2, y2),
      });
  };
  paddingBand('top', stroke.left, stroke.top, innerRight, areaTop);
  paddingBand('right', areaRight, areaTop, innerRight, areaBottom);
  paddingBand('bottom', stroke.left, areaBottom, innerRight, innerBottom);
  paddingBand('left', stroke.left, areaTop, areaLeft, areaBottom);
  const horizontal = layout.direction === 'horizontal';
  const lines = classifyAutoLayoutLines(
    items,
    layout.direction,
    layout.wrap,
    input.lineItemCounts,
  );
  const mainStart = (item: AutoLayoutInsertionItem) =>
    horizontal ? item.x : item.y;
  const mainEnd = (item: AutoLayoutInsertionItem) =>
    mainStart(item) + (horizontal ? item.width : item.height);
  const mainSegment = (
    main: number,
    crossStart: number,
    crossEnd: number,
  ): AutoLayoutCanvasSegment =>
    horizontal
      ? segment(main, crossStart, main, crossEnd)
      : segment(crossStart, main, crossEnd, main);
  const gapBands: AutoLayoutGapBand[] = [];
  const gapHandles: AutoLayoutGapHandle[] = [];
  const insertionSegments: AutoLayoutCanvasSegment[] = [];
  const lineInsertionSegments: AutoLayoutCanvasSegment[][] = [];

  const gap = (
    axis: AutoLayoutGapAxis,
    row: number,
    slot: number,
    start: number,
    end: number,
    crossStart: number,
    crossEnd: number,
    value: number | 'Auto',
  ) => {
    const identity: AutoLayoutGapIdentity = {
      id: `gap:${axis}:${row}:${slot}`,
      axis,
      row,
      slot,
    };
    const alongX = axis === 'main' ? horizontal : !horizontal;
    const middle = (start + end) / 2;
    const seam = alongX
      ? segment(middle, crossStart, middle, crossEnd)
      : segment(crossStart, middle, crossEnd, middle);
    gapHandles.push({
      ...identity,
      value,
      segment: seam,
      position: midpoint(seam),
    });
    if (end > start) {
      gapBands.push({
        ...identity,
        quad: alongX
          ? quad(start, crossStart, end, crossEnd)
          : quad(crossStart, start, crossEnd, end),
      });
    }
    return seam;
  };

  for (const [row, line] of lines.entries()) {
    const first = line.items[0]!;
    const own: AutoLayoutCanvasSegment[] = [];
    own.push(mainSegment(mainStart(first), line.crossStart, line.crossEnd));
    for (let index = 1; index < line.items.length; index++) {
      const slot = line.start + index;
      own[index] = gap(
        'main',
        row,
        slot,
        mainEnd(line.items[index - 1]!),
        mainStart(line.items[index]!),
        line.crossStart,
        line.crossEnd,
        layout.distribution.mode === 'packed'
          ? layout.distribution.gap
          : 'Auto',
      );
    }
    own.push(
      mainSegment(mainEnd(line.items.at(-1)!), line.crossStart, line.crossEnd),
    );
    lineInsertionSegments.push(own);
    // Later rows overwrite this row's end slot with their own start slot.
    for (const [offset, seam] of own.entries())
      insertionSegments[line.start + offset] = seam;
  }
  for (let row = 0; row < lines.length - 1; row++) {
    const before = lines[row]!;
    const after = lines[row + 1]!;
    gap(
      'counter',
      row,
      after.start,
      before.crossEnd,
      after.crossStart,
      Math.min(before.mainStart, after.mainStart),
      Math.max(before.mainEnd, after.mainEnd),
      layout.counterAxis.mode === 'space-between'
        ? 'Auto'
        : (layout.counterAxis.gap ?? layout.distribution.gap),
    );
  }
  if (items.length === 0) {
    const empty = horizontal
      ? segment(left, top, left, bottom)
      : segment(left, top, right, top);
    insertionSegments.push(empty);
    lineInsertionSegments.push([empty]);
  }
  return {
    contentQuad: quad(left, top, right, bottom),
    paddingHandles,
    paddingBands,
    gapBands,
    gapHandles,
    insertionSegments,
    lineInsertionSegments,
  };
}

/** Project a resolved slot without a second insertion policy. A bare index takes
 * the canonical seam; a line-keyed slot keeps a Wrap row's end on that row. */
export function insertionSegment(
  input: AutoLayoutCanvasInput,
  slot: number | AutoLayoutInsertionSlot,
): AutoLayoutCanvasSegment | null {
  return prepareInsertionSegments(input)?.(slot) ?? null;
}

/** Prepare the seams before the pointer starts choosing between them. */
export function prepareInsertionSegments(
  input: AutoLayoutCanvasInput,
):
  | ((slot: number | AutoLayoutInsertionSlot) => AutoLayoutCanvasSegment | null)
  | null {
  const geometry = projectAutoLayoutCanvas(input);
  if (!geometry) return null;
  const { insertionSegments, lineInsertionSegments } = geometry;
  const slotCount = input.items.length;
  const starts: number[] = [];
  let start = 0;
  for (const line of lineInsertionSegments) {
    starts.push(start);
    start += line.length - 1;
  }
  return (slot) => {
    const index = Math.max(
      0,
      Math.min(
        Math.trunc(typeof slot === 'number' ? slot : slot.index),
        slotCount,
      ),
    );
    if (typeof slot !== 'number') {
      const lineStart = starts[slot.line];
      const seam =
        lineStart === undefined
          ? undefined
          : lineInsertionSegments[slot.line]?.[index - lineStart];
      if (seam) return seam;
    }
    return insertionSegments[index] ?? null;
  };
}
