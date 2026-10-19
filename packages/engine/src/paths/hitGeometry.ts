import type { Point } from '../geometry/types';
import type { FillRule, SubPath } from '../nodes/types';

/**
 * How far a point is from the region a contour PAINTS — `0` when it is ON it.
 *
 * That region is the contour's INTERIOR under `fillRule`, plus the band `outset`
 * wide that its strokes paint OUTSIDE the outline. Nothing here reads a fill or
 * a colour — a shape with no fill, or a fully transparent one, occupies exactly
 * the same region as an opaque one, which is what makes an invisible rectangle
 * still grabbable.
 *
 * A DISTANCE rather than a yes/no, because the pointer is forgiven a little: an
 * element is grabbable from within a short reach of what it draws, and the
 * caller compares this number against the reach it is willing to give. The same
 * number orders two elements the pointer sits between, so the nearer one can
 * win. Both questions are the one measurement, asked once.
 *
 * WHAT THE INTERIOR MEANS. Every subpath is CLOSED for the interior test,
 * whether or not it is closed as drawn: an open path is filled as if its last
 * anchor ran back to its first, which is how it is painted, so it is clickable
 * across the area it visibly fills. The winding is accumulated across ALL
 * subpaths at once, so a compound path's inner ring is a HOLE — under `evenodd`
 * whichever way it is wound, under `nonzero` when it is wound back against the
 * outer ring — and a click passes straight through it.
 *
 * WHAT THE OUTSET MEANS. It is the outward reach of the widest visible stroke
 * (`getNodeStrokeOutset`), and it applies to the segments that are actually
 * DRAWN, so an open path's implied closing edge carries no stroke even though
 * it bounds the fill. The distance to that implied edge is still measured — it
 * is a boundary of the painted region — it simply gets no stroke to stand on.
 * Effects are deliberately not part of `outset`, so a shadow or a blur never
 * makes an element bigger to point at.
 *
 * `maxDistance` is how far the caller cares to look: anything farther comes back
 * as `Infinity`. It is a statement about the ANSWER and NEVER about how the
 * answer is reached. Nothing here reads it to decide how finely to resolve a
 * curve, how much of the outline to skip, or whether to look at all — the
 * measurement is identical whatever ceiling it is given, so a caller can measure
 * once and compare against any reach it likes, and asking twice cannot disagree
 * with itself. Every shortcut that keyed on the ceiling produced the same bug in
 * a different disguise: a shape the pointer was demonstrably near, measured at
 * some distance, and then refused at exactly that distance.
 *
 * EXACTNESS. Curved segments are solved, not sampled: the interior test splits
 * each cubic at its y-extrema and bisects the resulting monotone pieces, so the
 * boundary is resolved to floating-point precision and no chord ever cuts a
 * corner. Only the distance outside the outline flattens, and it does so to a
 * tolerance derived from the SEGMENT — its own stroke, or its own bend — so its
 * error stays a fixed small fraction of the thing being measured rather than a
 * fixed distance on the canvas.
 *
 * The point and the contour must be in the SAME space; callers hold a node's
 * contour in its local space and map the pointer into it.
 */
export function distanceToSubPaths(
  subPaths: readonly SubPath[],
  point: Point,
  fillRule: FillRule,
  outset = 0,
  maxDistance = Infinity,
): number {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return Infinity;
  if (insideContour(subPaths, point, fillRule)) return 0;
  const distance = distanceToOutline(subPaths, point, outset);
  return distance > maxDistance ? Infinity : distance;
}

/** Distance to the drawn stroke contour; open paths omit their implied closing edge. */
export function distanceToDrawnOutline(
  subPaths: readonly SubPath[],
  point: Point,
): number {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return Infinity;
  return distanceToOutline(subPaths, point, 0, true);
}

/**
 * One drawn or implied piece of a contour, as a cubic with ABSOLUTE controls.
 *
 * `curved` is false when NEITHER anchor carries a handle — the piece is then a
 * straight line and gets the cheaper line rule. A handle that happens to be the
 * zero vector still counts as curved: the two answers agree, so paying for the
 * general path is cheaper than checking.
 *
 * `drawn` is false for the ONE segment an open subpath never draws: the edge
 * from its last anchor back to its first. The fill closes there and so the
 * region has a boundary there, but no stroke stands on it.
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
  drawn: boolean,
) => boolean | void;

/**
 * Walk a subpath's segments, ALWAYS including the one from the last anchor back
 * to the first — a fill closes what the outline leaves open, so that edge is
 * part of the region's boundary either way. Only `drawn` tells the two apart.
 */
function forEachSegment(subPath: SubPath, visit: SegmentVisitor): void {
  const { vertices } = subPath;
  const count = vertices.length;
  if (count < 2) return;

  for (let index = 0; index < count; index++) {
    const from = vertices[index]!;
    const to = vertices[(index + 1) % count]!;
    const outX = from.x + (from.handleOut?.x ?? 0);
    const outY = from.y + (from.handleOut?.y ?? 0);
    const inX = to.x + (to.handleIn?.x ?? 0);
    const inY = to.y + (to.handleIn?.y ?? 0);
    const curved = from.handleOut !== null || to.handleIn !== null;
    const drawn = index < count - 1 || subPath.closed;
    if (
      visit(from.x, from.y, outX, outY, inX, inY, to.x, to.y, curved, drawn) ===
      true
    ) {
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
    forEachSegment(subPath, (x0, y0, x1, y1, x2, y2, x3, y3, curved) => {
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
 * How far the point is from the outline, once each DRAWN segment is credited
 * with the `outset` its stroke paints. `0` means the point stands on the paint.
 *
 * Curved segments are flattened, and the fineness is a property of the SEGMENT
 * and its stroke ALONE — never of `maxDistance`. That restraint is load-bearing:
 * a caller measures a node once and then probes at exactly the number it got
 * back, so the second measurement must be the first one, bit for bit. Letting
 * the ceiling set the tolerance made the second pass flatten a curve more finely
 * than the first, which reports a slightly LARGER distance — and a node then
 * refused the very reach it had just asked for.
 *
 * The stroke is credited as a ROUND join: it reaches `outset` from the outline
 * in every direction, so the spike a MITRE join paints past a sharp corner is
 * not part of it. The shortfall is confined to the corner itself and never
 * exceeds the stroke's own width, so what it costs is a few square units of
 * grab area on an acute vertex — not a region anyone aims at.
 *
 * A segment whose own box is already farther than the nearest thing found SO
 * FAR is skipped without being measured, so the cost tracks the few segments
 * that could actually be the answer. The bound is the running best and nothing
 * else — deliberately not `maxDistance`, for the same reason the tolerance is
 * not: seeding it from the caller's ceiling makes a second pass at a tighter
 * ceiling skip the very segment the first pass answered with, and report
 * `Infinity` for a shape it had just measured.
 */
function distanceToOutline(
  subPaths: readonly SubPath[],
  point: Point,
  outset: number,
  drawnOnly = false,
): number {
  let best = Infinity;

  for (const subPath of subPaths) {
    const only =
      subPath.vertices.length === 1 ? subPath.vertices[0] : undefined;
    if (only !== undefined) {
      const gap = Math.sqrt(distanceSquaredToPoint(point, only.x, only.y));
      best = Math.min(best, Math.max(0, gap - outset));
      if (best === 0) return 0;
      continue;
    }
    forEachSegment(subPath, (x0, y0, x1, y1, x2, y2, x3, y3, curved, drawn) => {
      if (drawnOnly && !drawn) return false;
      const reach = drawn ? outset : 0;
      const limit = best + reach;
      if (
        distanceToHull(point, x0, y0, x1, y1, x2, y2, x3, y3, curved) > limit
      ) {
        return false;
      }
      if (!curved) {
        const gap = Math.sqrt(distanceSquaredToSegment(point, x0, y0, x3, y3));
        best = Math.min(best, Math.max(0, gap - reach));
        return best === 0;
      }
      const steps = flatteningSteps(x0, y0, x1, y1, x2, y2, x3, y3, reach);
      let previousX = x0;
      let previousY = y0;
      for (let step = 1; step <= steps; step++) {
        const t = step / steps;
        const nextX = cubicAt(t, x0, x1, x2, x3);
        const nextY = cubicAt(t, y0, y1, y2, y3);
        const gap = Math.sqrt(
          distanceSquaredToSegment(point, previousX, previousY, nextX, nextY),
        );
        best = Math.min(best, Math.max(0, gap - reach));
        if (best === 0) return true;
        previousX = nextX;
        previousY = nextY;
      }
      return false;
    });
    if (best === 0) return 0;
  }
  return best;
}

/**
 * Distance from the point to the box holding a segment's control hull — never
 * more than the distance to the segment itself, because a cubic stays inside
 * that hull. Cheap enough to run per segment, and it is what lets the walk skip
 * everything that cannot be the nearest thing.
 *
 * `geometry/bounds.ts`'s `distanceToBounds` and `scene/shapeHit.ts`'s
 * `distanceToLocalBox` answer the same question about a box that is already
 * built. This one DERIVES the box from eight loose coordinates and runs per
 * segment inside a pointer move, which is the whole reason those coordinates
 * travel loose — routing it through either sibling would allocate a box per
 * segment for three lines of arithmetic.
 */
function distanceToHull(
  point: Point,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  curved: boolean,
): number {
  const minX = curved ? Math.min(x0, x1, x2, x3) : Math.min(x0, x3);
  const maxX = curved ? Math.max(x0, x1, x2, x3) : Math.max(x0, x3);
  const minY = curved ? Math.min(y0, y1, y2, y3) : Math.min(y0, y3);
  const maxY = curved ? Math.max(y0, y1, y2, y3) : Math.max(y0, y3);
  const dx = Math.max(minX - point.x, 0, point.x - maxX);
  const dy = Math.max(minY - point.y, 0, point.y - maxY);
  return Math.hypot(dx, dy);
}

/**
 * How many equal pieces to break a cubic into before measuring against its
 * chords.
 *
 * A cubic stays within `(3/4)·M` of the straight line between its endpoints,
 * where `M` is the larger distance from a control point to the third-point of
 * that line, and subdividing into `n` equal pieces divides that bound by `n²`.
 * The tolerance asked of a piece is a hundredth of the stroke it carries, or —
 * where there is no stroke to scale by — a ten-thousandth of the curve's own
 * bend, so the answer is always fine RELATIVE TO THE THING BEING MEASURED
 * rather than to a fixed distance that is too coarse on a small curve and too
 * expensive on a large one.
 *
 * Both terms are properties of the segment, so the count is stable across calls
 * — see the note on `distanceToOutline` for why that matters.
 *
 * The bend term bounds the count at `BEND_LIMITED_STEPS` whatever the curve, so
 * no authored path can spend unbounded time inside a pointer move. That bound is
 * taken here as a MINIMUM against the stroke's own term rather than derived from
 * a tolerance the two terms share, and the difference is not cosmetic: the two
 * spellings are algebraically identical, but dividing by a shared tolerance
 * divides by zero the moment `deviation · 1e-4` underflows — which it does for a
 * curve whose handles are around 1e-320 — and `Math.ceil(Math.sqrt(x / 0))` is
 * `Infinity`, which the caller then counts up to. An authored path can carry
 * numbers like that; a pointer move must not hang on one.
 */
/** `ceil(sqrt(3 / (4 · 1e-4)))` — the count at which a piece is within a
 *  ten-thousandth of the curve's own bend, and the ceiling on all of them. */
const BEND_LIMITED_STEPS = 87;

function flatteningSteps(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  outset: number,
): number {
  const deviation = Math.max(
    Math.hypot(x1 - (2 * x0 + x3) / 3, y1 - (2 * y0 + y3) / 3),
    Math.hypot(x2 - (x0 + 2 * x3) / 3, y2 - (y0 + 2 * y3) / 3),
  );
  if (!(deviation > 0)) return 1;
  const byStroke = Math.ceil(Math.sqrt((3 * deviation) / (4 * outset * 0.01)));
  // NaN cannot arise (`deviation > 0` here), but a zero or tiny `outset` sends
  // `byStroke` to Infinity, where the bend limit is the answer.
  return Math.max(1, Math.min(BEND_LIMITED_STEPS, byStroke));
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
