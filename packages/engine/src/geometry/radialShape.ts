import type { Point } from './types';
import type { PathVertex, SubPath } from '../nodes/types';

/**
 * Radial-shape geometry — the ONE pure kernel behind polygon and star nodes.
 *
 * A radial shape is `pointCount` outer vertices spaced evenly around a circle.
 * With no inner ratio it is a regular polygon; with an inner ratio it is a star
 * (an inner vertex is interleaved between each pair of outer vertices at
 * `innerRatio × outerRadius`). There is a single generator for both — the ratio
 * being absent/undefined is the only thing that distinguishes a polygon.
 *
 * Orientation (canonical, confirmed against the live editor oracle): the contour
 * begins at the TOP (`-π/2`) and walks CLOCKWISE in screen coordinates (y-down).
 * The first outer vertex is therefore top-facing.
 *
 * Output convention matches `rectToSubPath` / `ellipseToSubPath`:
 * `radialShapePoints` emits the sharp vertices in a NORMALIZED `[0,1]×[0,1]` box
 * (top-left origin, y-down) whose bounds the shape fills exactly, and
 * `buildRadialContour` scales that into a `[0,width]×[0,height]` box and applies
 * corner radius + smoothing. Downstream (node transform, render-core transport)
 * maps the box onto the node.
 */

/** Authoring minimum for a radial shape's point count (inclusive). */
export const RADIAL_MIN_POINT_COUNT = 3;
/** Authoring maximum for a radial shape's point count (inclusive). */
export const RADIAL_MAX_POINT_COUNT = 60;
/** Default star inner-radius ratio surfaced by the authoring UI (38.2%). */
export const DEFAULT_STAR_INNER_RATIO = 0.382;

/** A shape whose bounds collapse below this are treated as degenerate. */
const EPSILON = 1e-9;

export interface RadialShapeSpec {
  /** Number of outer points. A safe integer in `[3, 60]`; else the shape is invalid. */
  pointCount: number;
  /**
   * Star inner-radius ratio in the model range `[0, 1]` (0 and 1 both valid).
   * Absent/undefined ⇒ regular polygon. Present ⇒ star with `2 × pointCount`
   * vertices. The authoring UI narrows the control to `[0.001, 1]`; the kernel
   * honours the full model range and never silently clamps an extreme ratio.
   */
  innerRatio?: number;
}

export interface RadialContourSpec extends RadialShapeSpec {
  /** Finite signed target width (box space `[0, width]`); negatives mirror. */
  width: number;
  /** Finite signed target height (box space `[0, height]`); negatives mirror. */
  height: number;
  /**
   * Uniform corner radius in box units. Non-negative; the effective radius at
   * each vertex is clamped by the two adjacent edge lengths so the contour can
   * never self-cross. Absent/0 ⇒ sharp corners.
   */
  cornerRadius?: number;
  /** Corner smoothing in `[0, 1]` (0 = circular arc, 1 = maximally squircled). */
  cornerSmoothing?: number;
}

function isValidPointCount(pointCount: number): boolean {
  return (
    Number.isSafeInteger(pointCount) &&
    pointCount >= RADIAL_MIN_POINT_COUNT &&
    pointCount <= RADIAL_MAX_POINT_COUNT
  );
}

function isValidRatio(innerRatio: number | undefined): boolean {
  return (
    innerRatio === undefined ||
    (Number.isFinite(innerRatio) && innerRatio >= 0 && innerRatio <= 1)
  );
}

/**
 * The sharp vertices of a radial shape, normalized so the shape's bounding box
 * fills `[0,1]×[0,1]` exactly. Returns `null` for an out-of-range point count or
 * inner ratio.
 */
export function radialShapePoints(spec: RadialShapeSpec): Point[] | null {
  const { pointCount, innerRatio } = spec;
  if (!isValidPointCount(pointCount) || !isValidRatio(innerRatio)) return null;

  const isStar = innerRatio !== undefined;
  const raw: Point[] = [];
  const step = (2 * Math.PI) / pointCount;

  for (let i = 0; i < pointCount; i++) {
    // theta = -π/2 (top) + i·step, walked clockwise in screen space (y-down).
    const outerTheta = -Math.PI / 2 + i * step;
    raw.push({ x: Math.cos(outerTheta), y: Math.sin(outerTheta) });
    if (isStar) {
      const innerTheta = outerTheta + step / 2;
      raw.push({
        x: Math.cos(innerTheta) * innerRatio,
        y: Math.sin(innerTheta) * innerRatio,
      });
    }
  }

  return normalizeToUnitBox(raw);
}

function normalizeToUnitBox(raw: readonly Point[]): Point[] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of raw) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const dx = spanX > EPSILON ? spanX : EPSILON;
  const dy = spanY > EPSILON ? spanY : EPSILON;
  return raw.map((p) => ({ x: (p.x - minX) / dx, y: (p.y - minY) / dy }));
}

function straightVertex(x: number, y: number): PathVertex {
  return { x, y, handleIn: null, handleOut: null, vertexType: 'straight' };
}

/**
 * The full radial contour in `[0,width]×[0,height]` box space, with corner
 * radius + smoothing applied. Returns `null` for an invalid point count /
 * ratio or a non-finite dimension. Finite signed and zero dimensions remain
 * valid so live effective boxes preserve mirror and degenerate behavior.
 */
export function buildRadialContour(spec: RadialContourSpec): SubPath | null {
  const { pointCount, innerRatio, width, height, cornerRadius, cornerSmoothing } = spec;
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  const normalized = radialShapePoints({ pointCount, innerRatio });
  if (normalized === null) return null;

  const points = normalized.map((p) => ({ x: p.x * width, y: p.y * height }));

  const radius = Number.isFinite(cornerRadius) ? Math.max(0, cornerRadius as number) : 0;
  const smoothing = Number.isFinite(cornerSmoothing)
    ? Math.max(0, Math.min(1, cornerSmoothing as number))
    : 0;

  if (radius <= 0) {
    return { vertices: points.map((p) => straightVertex(p.x, p.y)), closed: true };
  }

  const vertices: PathVertex[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n]!;
    const curr = points[i]!;
    const next = points[(i + 1) % n]!;
    const rounded = roundCorner(prev, curr, next, radius, smoothing);
    if (rounded === null) {
      vertices.push(straightVertex(curr.x, curr.y));
    } else {
      vertices.push(rounded.a, rounded.b);
    }
  }
  return { vertices, closed: true };
}

/**
 * Round the corner at `curr` (between edges from `prev` and to `next`) with a
 * circular arc tangent to both edges. The tangent setback is clamped to half the
 * shorter adjacent edge so neighbouring corners never overlap. Returns the two
 * tangent anchors (`a` toward `prev`, `b` toward `next`) carrying the arc's
 * bezier handles, or `null` when the corner is degenerate (zero-length edge,
 * collinear, or a collapsed spike) and should stay a sharp vertex.
 */
function roundCorner(
  prev: Point,
  curr: Point,
  next: Point,
  radius: number,
  smoothing: number,
): { a: PathVertex; b: PathVertex } | null {
  const inX = prev.x - curr.x;
  const inY = prev.y - curr.y;
  const outX = next.x - curr.x;
  const outY = next.y - curr.y;
  const lenIn = Math.hypot(inX, inY);
  const lenOut = Math.hypot(outX, outY);
  if (lenIn < EPSILON || lenOut < EPSILON) return null;

  // Unit edge directions emanating from the corner vertex.
  const ux = inX / lenIn;
  const uy = inY / lenIn;
  const vx = outX / lenOut;
  const vy = outY / lenOut;

  const cosA = Math.max(-1, Math.min(1, ux * vx + uy * vy));
  const alpha = Math.acos(cosA); // interior angle at the corner
  // Collinear (straight-through) or collapsed spike ⇒ nothing to round.
  if (alpha < EPSILON || Math.PI - alpha < EPSILON) return null;

  const tanHalf = Math.tan(alpha / 2);
  const maxSetback = Math.min(lenIn, lenOut) / 2;
  let setback = tanHalf > EPSILON ? radius / tanHalf : maxSetback;
  setback = Math.min(setback, maxSetback);
  if (setback < EPSILON) return null;

  const ax = curr.x + ux * setback;
  const ay = curr.y + uy * setback;
  const bx = curr.x + vx * setback;
  const by = curr.y + vy * setback;

  // Cubic approximation of the tangent arc: handle length along each tangent is
  // r·(4/3)·tan(sweep/4) with sweep = π − α; smoothing extends it toward a
  // flatter, squircle-like corner. Handles point from each anchor toward the
  // (shared) corner apex, which is the arc's tangent direction there.
  const effRadius = setback * tanHalf;
  const sweep = Math.PI - alpha;
  const handleLen = effRadius * (4 / 3) * Math.tan(sweep / 4) * (1 + smoothing);

  const a: PathVertex = {
    x: ax,
    y: ay,
    handleIn: null,
    handleOut: { x: -ux * handleLen, y: -uy * handleLen },
    vertexType: 'asymmetric',
  };
  const b: PathVertex = {
    x: bx,
    y: by,
    handleIn: { x: -vx * handleLen, y: -vy * handleLen },
    handleOut: null,
    vertexType: 'asymmetric',
  };
  return { a, b };
}
