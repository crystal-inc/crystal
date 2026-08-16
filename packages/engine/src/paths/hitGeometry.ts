import type { Point } from '../geometry/types';
import type { FillRule, SubPath } from '../nodes/types';

/**
 * Point-in-contour: whether a point lands on the region a contour PAINTS.
 *
 * That region is the contour's INTERIOR under `fillRule`, plus the band `outset`
 * wide that its strokes paint OUTSIDE the outline. Nothing here reads a fill or
 * a colour — a shape with no fill, or a fully transparent one, occupies exactly
 * the same region as an opaque one, which is what makes an invisible rectangle
 * still grabbable.
 *
 * WHAT THE INTERIOR MEANS. Every subpath is CLOSED for the interior test,
 * whether or not it is closed as drawn: an open path is filled as if its last
 * anchor ran back to its first, which is how it is painted, so it is clickable
 * across the area it visibly fills. The winding is accumulated across ALL
 * subpaths at once, so a compound path's inner ring is a HOLE — under `evenodd`
 * whichever way it is wound, under `nonzero` when it is wound back against the
 * outer ring — and a click passes straight through it.
 *
 * WHAT THE BAND MEANS. The band follows the segments that are actually DRAWN,
 * so an open path's implied closing edge carries no stroke even though it
 * bounds the fill. `outset` is the outward reach of the widest visible stroke
 * (`getNodeStrokeOutset`); effects are deliberately not part of it, so a shadow
 * or a blur never makes an element bigger to point at.
 *
 * EXACTNESS. Curved segments are solved, not sampled: the interior test splits
 * each cubic at its y-extrema and bisects the resulting monotone pieces, so the
 * boundary is resolved to floating-point precision and no chord ever cuts a
 * corner. Only the band flattens, and it does so to a tolerance derived from
 * `outset` itself, so its error stays a fixed small fraction of the reach being
 * measured rather than a fixed distance on the canvas.
 *
 * The point and the contour must be in the SAME space; callers hold a node's
 * contour in its local space and map the pointer into it.
 */
export function subPathsContainPoint(
  subPaths: readonly SubPath[],
  point: Point,
  fillRule: FillRule,
  outset = 0,
): boolean {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
  if (insideContour(subPaths, point, fillRule)) return true;
  return outset > 0 && withinStrokeBand(subPaths, point, outset);
}

/**
 * One drawn or implied piece of a contour, as a cubic with ABSOLUTE controls.
 *
 * `curved` is false when NEITHER anchor carries a handle — the piece is then a
 * straight line and gets the cheaper line rule. A handle that happens to be the
 * zero vector still counts as curved: the two answers agree, so paying for the
 * general path is cheaper than checking.
 *
 * The eight coordinates travel loose rather than as a `Cubic` value on purpose.
 * This walk runs per candidate per pointer move, and every hit test would
 * otherwise allocate one short-lived object per segment for nothing — the
 * numbers are read once, in order, by three call sites that never keep them.
 *
 * Return `true` to stop the walk.
 */
type SegmentVisitor = (
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  curved: boolean,
) => boolean | void;

/**
 * Walk a subpath's segments. `closeIt` adds the segment from the last anchor
 * back to the first — always true for the interior test (a fill closes what the
 * outline leaves open) and only for a genuinely closed subpath in the band.
 */
function forEachSegment(
  subPath: SubPath,
  closeIt: boolean,
  visit: SegmentVisitor,
): void {
  const { vertices } = subPath;
  const count = vertices.length;
  if (count < 2) return;

  const last = closeIt ? count : count - 1;
  for (let index = 0; index < last; index++) {
    const from = vertices[index]!;
    const to = vertices[(index + 1) % count]!;
    const outX = from.x + (from.handleOut?.x ?? 0);
    const outY = from.y + (from.handleOut?.y ?? 0);
    const inX = to.x + (to.handleIn?.x ?? 0);
    const inY = to.y + (to.handleIn?.y ?? 0);
    const curved = from.handleOut !== null || to.handleIn !== null;
    if (visit(from.x, from.y, outX, outY, inX, inY, to.x, to.y, curved) === true) {
      return;
    }
  }
}

/** Signed winding plus a raw crossing count — one walk answers both fill rules. */
interface CrossingTally {
  winding: number;
  count: number;
}

function insideContour(
  subPaths: readonly SubPath[],
  point: Point,
  fillRule: FillRule,
): boolean {
  const tally: CrossingTally = { winding: 0, count: 0 };
  for (const subPath of subPaths) {
    forEachSegment(subPath, true, (x0, y0, x1, y1, x2, y2, x3, y3, curved) => {
      if (curved) {
        tallyCubicCrossings(tally, point, x0, y0, x1, y1, x2, y2, x3, y3);
      } else {
        tallyLineCrossing(tally, point, x0, y0, x3, y3);
      }
    });
  }
  return fillRule === 'evenodd' ? tally.count % 2 === 1 : tally.winding !== 0;
}

/**
 * A ray cast in +x from `point` crosses this segment, or it does not.
 *
 * The rule is half-open in y — a crossing counts when the ray's height is in
 * `[yStart, yEnd)` — so a shared anchor belongs to exactly one of the two
 * segments meeting there, and a horizontal segment lying exactly on the ray
 * counts for neither. The curved case uses the SAME rule on each of its
 * monotone pieces, which is what keeps the two consistent where they meet.
 */
function tallyLineCrossing(
  tally: CrossingTally,
  point: Point,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): void {
  // `side` > 0 when the point lies left of the directed segment.
  const side = (x1 - x0) * (point.y - y0) - (point.x - x0) * (y1 - y0);
  if (y0 <= point.y) {
    if (y1 > point.y && side > 0) {
      tally.winding += 1;
      tally.count += 1;
    }
    return;
  }
  if (y1 <= point.y && side < 0) {
    tally.winding -= 1;
    tally.count += 1;
  }
}

function cubicAt(
  t: number,
  p0: number,
  p1: number,
  p2: number,
  p3: number,
): number {
  const mt = 1 - t;
  return (
    mt * mt * mt * p0 +
    3 * mt * mt * t * p1 +
    3 * mt * t * t * p2 +
    t * t * t * p3
  );
}

/**
 * The cubic's crossings, found by splitting it where it turns in y.
 *
 * Between two turning points the curve is MONOTONE in y, so it meets the ray at
 * most once there and the piece can be treated exactly like a line segment: the
 * same half-open endpoint rule decides whether it crosses, and a bisection finds
 * where. Splitting first is what makes a tangency free — the curve touches the
 * ray at a turning point, both adjoining pieces END at that height rather than
 * passing through it, and neither counts.
 */
function tallyCubicCrossings(
  tally: CrossingTally,
  point: Point,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): void {
  // y'(t)/3 = A t² + B t + C
  const a = y3 - 3 * y2 + 3 * y1 - y0;
  const b = 2 * (y2 - 2 * y1 + y0);
  const c = y1 - y0;

  const splits: number[] = [];
  for (const t of quadraticRootsInUnitInterval(a, b, c)) splits.push(t);
  splits.sort((left, right) => left - right);

  let start = 0;
  let startY = y0;
  for (const end of [...splits, 1]) {
    if (end <= start) continue;
    const endY = cubicAt(end, y0, y1, y2, y3);
    tallyMonotoneCrossing(
      tally,
      point,
      start,
      startY,
      end,
      endY,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
      x3,
      y3,
    );
    start = end;
    startY = endY;
  }
}

/**
 * One monotone piece of a cubic, against the ray.
 *
 * The piece is `[tStart, tEnd]` of the whole cubic rather than a cubic of its
 * own, so the parameter list carries both — the piece's bounds and the curve
 * they index into. Subdividing to hand this function four control points would
 * mean building two throwaway cubics per turning point on every pointer move,
 * and the whole reason the curve is split is to avoid that kind of work.
 */
function tallyMonotoneCrossing(
  tally: CrossingTally,
  point: Point,
  tStart: number,
  yStart: number,
  tEnd: number,
  yEnd: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): void {
  const rising = yStart <= point.y && yEnd > point.y;
  const falling = yEnd <= point.y && yStart > point.y;
  if (!rising && !falling) return;

  // Monotone in y over [tStart, tEnd] and straddling the ray, so bisection
  // converges on the one parameter where the curve meets it.
  let lo = tStart;
  let hi = tEnd;
  for (let step = 0; step < 60 && hi - lo > Number.EPSILON; step++) {
    const mid = (lo + hi) / 2;
    const above = cubicAt(mid, y0, y1, y2, y3) > point.y;
    if (above === rising) hi = mid;
    else lo = mid;
  }
  if (cubicAt((lo + hi) / 2, x0, x1, x2, x3) <= point.x) return;

  tally.winding += rising ? 1 : -1;
  tally.count += 1;
}

/** Real roots of `a t² + b t + c` strictly inside `(0, 1)`. */
function quadraticRootsInUnitInterval(
  a: number,
  b: number,
  c: number,
): number[] {
  const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(c));
  if (scale === 0 || !Number.isFinite(scale)) return [];
  const inside = (t: number): boolean => t > 0 && t < 1;

  if (Math.abs(a) <= scale * 1e-14) {
    if (Math.abs(b) <= scale * 1e-14) return [];
    const t = -c / b;
    return inside(t) ? [t] : [];
  }
  const discriminant = b * b - 4 * a * c;
  if (discriminant <= 0) return [];
  // Citardauq rather than the schoolbook form: when `b² ≫ 4ac` the two roots
  // are wildly different sizes, and `-b + √D` is then a subtraction of two
  // near-equal numbers that throws away most of the small root's digits.
  // Taking the sign of `b` keeps that subtraction out of the arithmetic and
  // recovers the other root by the product of the roots, `c / a`.
  const root = Math.sqrt(discriminant);
  const stable = -(b + Math.sign(b || 1) * root) / 2;
  return [stable / a, stable === 0 ? 0 : c / stable].filter(inside);
}

/**
 * Is the point within `outset` of a DRAWN segment?
 *
 * Curved segments are flattened to a tolerance of one part in a hundred of
 * `outset`, so the band's edge is measured to a fixed fraction of its own width
 * — tight where the stroke is hairline, cheap where it is thick — rather than
 * to a fixed distance that would be far too coarse at one end and far too
 * expensive at the other.
 *
 * The band is a ROUND join: it reaches `outset` from the outline in every
 * direction, so the spike a MITRE join paints past a sharp corner is not part
 * of it. The shortfall is confined to the corner itself and never exceeds the
 * stroke's own width, so what it costs is a few square units of grab area on an
 * acute vertex — not a region anyone aims at.
 */
function withinStrokeBand(
  subPaths: readonly SubPath[],
  point: Point,
  outset: number,
): boolean {
  const limit = outset * outset;
  const tolerance = Math.max(outset * 0.01, 1e-9);

  for (const subPath of subPaths) {
    const only = subPath.vertices.length === 1 ? subPath.vertices[0] : undefined;
    if (only !== undefined) {
      if (distanceSquaredToPoint(point, only.x, only.y) <= limit) return true;
      continue;
    }
    let found = false;
    forEachSegment(
      subPath,
      subPath.closed,
      (x0, y0, x1, y1, x2, y2, x3, y3, curved) => {
        if (!curved) {
          found = distanceSquaredToSegment(point, x0, y0, x3, y3) <= limit;
          return found;
        }
        const steps = flatteningSteps(x0, y0, x1, y1, x2, y2, x3, y3, tolerance);
        let previousX = x0;
        let previousY = y0;
        for (let step = 1; step <= steps; step++) {
          const t = step / steps;
          const nextX = cubicAt(t, x0, x1, x2, x3);
          const nextY = cubicAt(t, y0, y1, y2, y3);
          if (
            distanceSquaredToSegment(point, previousX, previousY, nextX, nextY) <=
            limit
          ) {
            found = true;
            return true;
          }
          previousX = nextX;
          previousY = nextY;
        }
        return false;
      },
    );
    if (found) return true;
  }
  return false;
}

/**
 * How many equal pieces hold a cubic within `tolerance` of its chords.
 *
 * A cubic stays within `(3/4)·M` of the straight line between its endpoints,
 * where `M` is the larger distance from a control point to the third-point of
 * that line, and subdividing into `n` equal pieces divides that bound by `n²`.
 *
 * The count is CAPPED at 256, so a curve whose control hull is more than ~4
 * million times the tolerance is flattened more coarsely than asked. That
 * ceiling is what stops a pathological authored path from spending unbounded
 * time inside a pointer move; it costs accuracy only in the stroke band, where
 * the tolerance is already a hundredth of the reach being measured.
 */
function flatteningSteps(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  tolerance: number,
): number {
  const deviation = Math.max(
    Math.hypot(x1 - (2 * x0 + x3) / 3, y1 - (2 * y0 + y3) / 3),
    Math.hypot(x2 - (x0 + 2 * x3) / 3, y2 - (y0 + 2 * y3) / 3),
  );
  if (!(deviation > 0)) return 1;
  const steps = Math.ceil(Math.sqrt((3 * deviation) / (4 * tolerance)));
  return Math.min(256, Math.max(1, steps));
}

function distanceSquaredToPoint(point: Point, x: number, y: number): number {
  const dx = point.x - x;
  const dy = point.y - y;
  return dx * dx + dy * dy;
}

function distanceSquaredToSegment(
  point: Point,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return distanceSquaredToPoint(point, x0, y0);
  const t = Math.max(
    0,
    Math.min(1, ((point.x - x0) * dx + (point.y - y0) * dy) / lengthSquared),
  );
  return distanceSquaredToPoint(point, x0 + t * dx, y0 + t * dy);
}
