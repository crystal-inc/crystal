import type { EdgeValues } from '@repo/shared';
import type { PathVertex, SubPath } from '../nodes/types';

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
export interface CornerRadii {
  tl: PerCornerEllipse;
  tr: PerCornerEllipse;
  br: PerCornerEllipse;
  bl: PerCornerEllipse;
}

function straightVertex(x: number, y: number): PathVertex {
  return { x, y, handleIn: null, handleOut: null, vertexType: 'straight' };
}

/** Clamp a radius to `[0, max]` (a negative `max`, from overlapping insets, yields 0). */
function clampRadius(value: number, max: number): number {
  return Math.max(0, Math.min(value, max));
}

/**
 * Build a closed rounded-rectangle contour with per-corner (possibly elliptical)
 * radii and per-side signed insets.
 *
 * Each corner's `rx` is clamped to half the working rect's width and `ry` to
 * half its height, so neighboring corners sharing an edge can never overlap →
 * the contour never self-crosses. A corner whose clamped `rx` and `ry` are BOTH
 * `0` collapses to a single sharp `straight` vertex; otherwise it emits its two
 * edge-tangent vertices (`asymmetric`), connected to the neighbors by straight
 * segments. The contour is emitted clockwise starting at the top-left corner.
 */
export function roundedRectContour(input: {
  width: number;
  height: number;
  cornerRadii: CornerRadii;
  insets: EdgeValues<number>;
}): SubPath {
  const { width, height, cornerRadii, insets } = input;

  // Working rect after applying signed insets.
  const L = insets.left;
  const T = insets.top;
  const R = width - insets.right;
  const B = height - insets.bottom;

  // Each corner's radius is clamped to half the span it shares with its
  // neighbor, so two corners on the same edge never overlap (no self-cross).
  const halfW = Math.max(0, (R - L) / 2);
  const halfH = Math.max(0, (B - T) / 2);

  const tlrx = clampRadius(cornerRadii.tl.rx, halfW);
  const tlry = clampRadius(cornerRadii.tl.ry, halfH);
  const trrx = clampRadius(cornerRadii.tr.rx, halfW);
  const trry = clampRadius(cornerRadii.tr.ry, halfH);
  const brrx = clampRadius(cornerRadii.br.rx, halfW);
  const brry = clampRadius(cornerRadii.br.ry, halfH);
  const blrx = clampRadius(cornerRadii.bl.rx, halfW);
  const blry = clampRadius(cornerRadii.bl.ry, halfH);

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
