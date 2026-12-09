import {
  expandSideValue,
  mapSides,
  type CornerValues,
  type SideValues,
} from '@repo/shared';
import type { StrokeWeight } from '@repo/paint';
import type { PathVertex, SubPath } from '../nodes/types';
import { contourCornerRadii, shareOfEdge } from './cornerKernel';

/**
 * Border geometry — the ONE generic rounded-rectangle contour builder that
 * corner radii AND per-side strokes both compose from.
 *
 * A rounded rectangle lives in box space `[0,width]×[0,height]` (top-left
 * origin, y-down, matching `rectToSubPath` / `ellipseToSubPath`). Each corner is
 * an elliptical arc of `(rx, ry)`; each side is pushed inward by a SIGNED inset
 * (positive = inward, negative = outward). The rect's own silhouette is
 * `insets = 0` + circular `cornerRadii`; a per-side stroke's outer/inner
 * contours are two calls with different insets and radii — no separate code
 * path. Corner radius (circular) is just the `rx === ry` special case.
 *
 * The KAPPA quarter-arc convention is shared with `paths/conversion.ts`: a
 * quarter ellipse's bezier handle length is `radius × KAPPA`, applied
 * independently per axis (horizontal handle `rx × KAPPA`, vertical
 * `ry × KAPPA`) exactly like `ellipseToSubPath`.
 */
const KAPPA = 0.5522847498;

/** A per-corner (possibly elliptical) radius. Both components are `>= 0`. */
export interface PerCornerEllipse {
  rx: number;
  ry: number;
}

/** Per-corner radii, keyed by corner. */
export type CornerRadii = CornerValues<PerCornerEllipse>;

function straightVertex(x: number, y: number): PathVertex {
  return { x, y, handleIn: null, handleOut: null, vertexType: 'straight' };
}

/** Clamp a radius to `[0, max]` (a negative `max`, from overlapping insets, yields 0). */
function clampRadius(value: number, max: number): number {
  return Math.max(0, Math.min(value, max));
}

/**
 * What a corner asks for along one axis: a negative or non-finite request reads
 * as `0`, exactly as the corner kernel reads `CornerSpec.radius`. This is also
 * what makes the value safe to hand to `shareOfEdge`, whose proportional
 * division is only meaningful over finite, non-negative demands.
 */
function askedReach(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

/**
 * Build a closed rounded-rectangle contour with per-corner (possibly elliptical)
 * radii and per-side signed insets.
 *
 * Each corner spends its horizontal reach on the horizontal edge it sits on and
 * its vertical reach on the vertical one, and each edge is divided between its
 * two corners by the ONE rule that says how — `shareOfEdge`, the same statement
 * the fill's corner kernel applies around a whole ring. So two corners sharing
 * an edge meet at most exactly (the contour never self-crosses), while a corner
 * whose neighbour asks nothing may take the WHOLE edge rather than stopping at
 * half of it — which is what keeps a border tracing the corner its own fill is
 * drawn with. The division is decided on the WORKING rectangle, after the
 * insets, because that is the rectangle these corners actually sit on.
 *
 * Each axis is budgeted on its own edge, with none of the kernel's
 * min-of-two-shares coupling, because the `(rx, ry)` this receives are already
 * two independent reaches. A caller holding a ROUND corner — one radius, which
 * has to fit both edges — must reduce it with {@link drawnCornerRadii} FIRST,
 * or a box far wider than it is tall will hand back an ellipse stretched along
 * the long edge where the fill draws a circle cut by the short one. That is
 * what `borderRegion` does before it grows or shrinks anything.
 *
 * A corner whose clamped `rx` and `ry` are BOTH `0` collapses to a single sharp
 * `straight` vertex; otherwise it emits its two edge-tangent vertices
 * (`asymmetric`), connected to the neighbors by straight segments. The contour
 * is emitted clockwise starting at the top-left corner.
 */
export function roundedRectContour(input: {
  width: number;
  height: number;
  cornerRadii: CornerRadii;
  insets: SideValues<number>;
}): SubPath {
  const { width, height, cornerRadii, insets } = input;

  // Working rect after applying signed insets.
  const L = insets.left;
  const T = insets.top;
  const R = width - insets.right;
  const B = height - insets.bottom;

  // The working rect's two spans. Every edge of it is one or the other, so the
  // horizontal edges are shared in `rx` and the vertical ones in `ry`.
  const spanW = Math.max(0, R - L);
  const spanH = Math.max(0, B - T);

  const tl = {
    rx: askedReach(cornerRadii.topLeft.rx),
    ry: askedReach(cornerRadii.topLeft.ry),
  };
  const tr = {
    rx: askedReach(cornerRadii.topRight.rx),
    ry: askedReach(cornerRadii.topRight.ry),
  };
  const br = {
    rx: askedReach(cornerRadii.bottomRight.rx),
    ry: askedReach(cornerRadii.bottomRight.ry),
  };
  const bl = {
    rx: askedReach(cornerRadii.bottomLeft.rx),
    ry: askedReach(cornerRadii.bottomLeft.ry),
  };

  // One division per edge, clockwise from the top. Each names the corner at its
  // NEAR end; the corner at the far end takes the remainder, so the two add up
  // to the edge exactly and can never overlap.
  const topShare = shareOfEdge(spanW, tl.rx, tr.rx);
  const rightShare = shareOfEdge(spanH, tr.ry, br.ry);
  const bottomShare = shareOfEdge(spanW, br.rx, bl.rx);
  const leftShare = shareOfEdge(spanH, bl.ry, tl.ry);

  const tlrx = clampRadius(tl.rx, topShare);
  const tlry = clampRadius(tl.ry, spanH - leftShare);
  const trrx = clampRadius(tr.rx, spanW - topShare);
  const trry = clampRadius(tr.ry, rightShare);
  const brrx = clampRadius(br.rx, bottomShare);
  const brry = clampRadius(br.ry, spanH - rightShare);
  const blrx = clampRadius(bl.rx, spanW - bottomShare);
  const blry = clampRadius(bl.ry, leftShare);

  const vertices: PathVertex[] = [];

  // Clockwise from top-left. Per corner: entering edge tangent, then leaving
  // edge tangent; the non-null handle points INTO the arc, the null handle
  // faces the straight edge.

  // Top-left corner at (L, T): up the left edge → right along the top edge.
  if (tlrx === 0 && tlry === 0) {
    vertices.push(straightVertex(L, T));
  } else {
    vertices.push({
      x: L,
      y: T + tlry,
      handleIn: null,
      handleOut: { x: 0, y: -tlry * KAPPA },
      vertexType: 'asymmetric',
    });
    vertices.push({
      x: L + tlrx,
      y: T,
      handleIn: { x: -tlrx * KAPPA, y: 0 },
      handleOut: null,
      vertexType: 'asymmetric',
    });
  }

  // Top-right corner at (R, T): right along the top edge → down the right edge.
  if (trrx === 0 && trry === 0) {
    vertices.push(straightVertex(R, T));
  } else {
    vertices.push({
      x: R - trrx,
      y: T,
      handleIn: null,
      handleOut: { x: trrx * KAPPA, y: 0 },
      vertexType: 'asymmetric',
    });
    vertices.push({
      x: R,
      y: T + trry,
      handleIn: { x: 0, y: -trry * KAPPA },
      handleOut: null,
      vertexType: 'asymmetric',
    });
  }

  // Bottom-right corner at (R, B): down the right edge → left along the bottom.
  if (brrx === 0 && brry === 0) {
    vertices.push(straightVertex(R, B));
  } else {
    vertices.push({
      x: R,
      y: B - brry,
      handleIn: null,
      handleOut: { x: 0, y: brry * KAPPA },
      vertexType: 'asymmetric',
    });
    vertices.push({
      x: R - brrx,
      y: B,
      handleIn: { x: brrx * KAPPA, y: 0 },
      handleOut: null,
      vertexType: 'asymmetric',
    });
  }

  // Bottom-left corner at (L, B): left along the bottom → up the left edge.
  if (blrx === 0 && blry === 0) {
    vertices.push(straightVertex(L, B));
  } else {
    vertices.push({
      x: L + blrx,
      y: B,
      handleIn: null,
      handleOut: { x: -blrx * KAPPA, y: 0 },
      vertexType: 'asymmetric',
    });
    vertices.push({
      x: L,
      y: B - blry,
      handleIn: { x: 0, y: blry * KAPPA },
      handleOut: null,
      vertexType: 'asymmetric',
    });
  }

  return { vertices, closed: true };
}

/**
 * The rect's OWN corner radii — one scalar (circular) radius per corner. Kept
 * distinct from per-side widths and from the elliptical
 * `CornerRadii` the builder consumes: this is the plain author-facing corner
 * radius that `borderRegion` grows/shrinks per side into the CSS ellipses below.
 */
export type RectCornerRadii = CornerValues<number>;

/** Split a side's width into an OUTWARD + INWARD portion by stroke alignment. */
function splitByPosition(
  width: number,
  position: 'inside' | 'outside' | 'center',
): { outward: number; inward: number } {
  if (position === 'inside') return { outward: 0, inward: width };
  if (position === 'outside') return { outward: width, inward: 0 };
  return { outward: width / 2, inward: width / 2 };
}

/**
 * The per-side OUTWARD reach of a stroke — how far each edge's painted border
 * extends OUTSIDE the box: `inside → 0`, `center → w/2`, `outside → w`, per side.
 * This is exactly the outward inset `borderRegion`'s outer contour uses (both go
 * through the same `splitByPosition`), so hit-test / selection bounds and SVG
 * export can read the per-side extent from ONE source and match the rendered
 * border instead of collapsing to the scalar max side.
 */
export function strokeOutwardExtents(
  weight: StrokeWeight,
  position: 'inside' | 'outside' | 'center',
): SideValues<number> {
  return mapSides(
    expandSideValue(weight),
    (side) => splitByPosition(side, position).outward,
  );
}

/**
 * The corner each of a box's four corners is actually DRAWN with — the author's
 * radii reduced to what the box affords, asked of the corner kernel rather than
 * worked out here.
 *
 * Every reader that has a rectangle and its requested radii, and needs to know
 * what the shape ACTUALLY has, starts here: the border ring below, and the SVG
 * exporter's two rounded-rect writers. A round corner's single radius is
 * bounded by BOTH edges it sits on and only the kernel, holding the whole ring,
 * can see that — on a box far wider than it is tall, a corner asking more than
 * the short edge allows is a circle cut by that edge, not an ellipse stretched
 * along the long one. Reducing here once is what keeps every one of those
 * readers drawing the same corner.
 */
export function drawnCornerRadii(
  box: { width: number; height: number },
  radii: RectCornerRadii,
): RectCornerRadii {
  const [topLeft = 0, topRight = 0, bottomRight = 0, bottomLeft = 0] =
    contourCornerRadii(
      [
        { x: 0, y: 0 },
        { x: box.width, y: 0 },
        { x: box.width, y: box.height },
        { x: 0, y: box.height },
      ],
      [radii.topLeft, radii.topRight, radii.bottomRight, radii.bottomLeft],
    );
  return { topLeft, topRight, bottomRight, bottomLeft };
}

/**
 * Build the `[outer, inner]` contour pair whose even-odd fill IS a rectangle's
 * per-side (or uniform) stroke border.
 *
 * The corner each side is grown or shrunk from is the corner the FILL draws
 * ({@link drawnCornerRadii}), not the raw request, so the border can never
 * trace a corner the shape itself does not have.
 *
 * Each side's width is split by `position` into an outward portion `o` (grows
 * the outer contour) and an inward portion `i` (shrinks the inner one). The
 * outer contour pushes out by `o` with radii grown to `r + o`; the inner pushes
 * in by `i` with the CSS elliptical rule — at each corner the horizontal radius
 * loses the horizontally-adjacent side's inward inset and the vertical radius
 * the vertically-adjacent side's, each clamped at 0. Growing a corner that fits
 * the box keeps it fitting the grown ring, so `roundedRectContour`'s per-axis
 * budget never reduces the outer contour. It can still bind on the INNER one:
 * the clamp at 0 means a corner asking nothing buys no headroom for the inset
 * taken off its side, so a neighbour that filled its edge can end up asking
 * more than the shrunken ring is long, and the budget is what holds it inside.
 * A uniform weight makes all `o`/`i` equal, so the
 * pair collapses to a plain rounded ring identical to a scalar stroke. A
 * zero-width side leaves outer and inner coincident there (no border on that
 * edge); an all-zero weight paints nothing and returns `[]`.
 */
export function borderRegion(
  box: { width: number; height: number },
  requested: RectCornerRadii,
  weight: StrokeWeight,
  position: 'inside' | 'outside' | 'center',
): SubPath[] {
  const w = expandSideValue(weight);
  if (w.top === 0 && w.right === 0 && w.bottom === 0 && w.left === 0) return [];

  const radii = drawnCornerRadii(box, requested);

  const top = splitByPosition(w.top, position);
  const right = splitByPosition(w.right, position);
  const bottom = splitByPosition(w.bottom, position);
  const left = splitByPosition(w.left, position);

  const o = {
    top: top.outward,
    right: right.outward,
    bottom: bottom.outward,
    left: left.outward,
  };
  const i = {
    top: top.inward,
    right: right.inward,
    bottom: bottom.inward,
    left: left.inward,
  };

  // A SHARP base corner (`r === 0`) stays sharp (mitered) even when an outward
  // stroke expands it — only an already-rounded corner grows to `r + outward`.
  // Rounding a 0-radius corner by the stroke width would be wrong: Figma/CSS
  // miter a sharp corner regardless of the stroke.
  const grow = (r: number, outward: number): number =>
    r > 0 ? r + outward : 0;
  const shrink = (r: number, inset: number): number => Math.max(0, r - inset);

  const outer = roundedRectContour({
    width: box.width,
    height: box.height,
    insets: { top: -o.top, right: -o.right, bottom: -o.bottom, left: -o.left },
    cornerRadii: {
      topLeft: {
        rx: grow(radii.topLeft, o.left),
        ry: grow(radii.topLeft, o.top),
      },
      topRight: {
        rx: grow(radii.topRight, o.right),
        ry: grow(radii.topRight, o.top),
      },
      bottomRight: {
        rx: grow(radii.bottomRight, o.right),
        ry: grow(radii.bottomRight, o.bottom),
      },
      bottomLeft: {
        rx: grow(radii.bottomLeft, o.left),
        ry: grow(radii.bottomLeft, o.bottom),
      },
    },
  });
  const inner = roundedRectContour({
    width: box.width,
    height: box.height,
    insets: { top: i.top, right: i.right, bottom: i.bottom, left: i.left },
    cornerRadii: {
      topLeft: {
        rx: shrink(radii.topLeft, i.left),
        ry: shrink(radii.topLeft, i.top),
      },
      topRight: {
        rx: shrink(radii.topRight, i.right),
        ry: shrink(radii.topRight, i.top),
      },
      bottomRight: {
        rx: shrink(radii.bottomRight, i.right),
        ry: shrink(radii.bottomRight, i.bottom),
      },
      bottomLeft: {
        rx: shrink(radii.bottomLeft, i.left),
        ry: shrink(radii.bottomLeft, i.bottom),
      },
    },
  });

  return [outer, inner];
}
