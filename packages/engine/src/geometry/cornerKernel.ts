import type { Point } from './types';
import type { PathVertex } from '../nodes/types';

/**
 * The ONE corner kernel — the only construction of a rounded or smoothed corner
 * in the product. A rectangle and a polygon dragged to the same corner
 * smoothing get the same corner out of here, because there is nowhere else for
 * either of them to get one.
 *
 * ## The construction
 *
 * A corner is two edges meeting at a vertex with interior angle `α`, turning by
 * `θ = π − α`. Rounding it lays a circle of radius `r` tangent to both edges;
 * tangency puts each contact point a SETBACK of `r / tan(α/2)` back along its
 * edge, and the arc between them sweeps exactly the turn `θ`.
 *
 * Smoothing spends part of that sweep on a pair of zero-curvature transitions
 * instead — the "Desperately seeking squircles" corner, whose curvature rises
 * from nothing at the straight edge rather than jumping to `1/r` the instant
 * the arc begins. `smoothing` is the fraction of the turn given away:
 * `arcMeasure = θ · (1 − smoothing)`, with the remainder split evenly into a
 * `tilt = θ · smoothing / 2` at each end, and the corner reaching `1 + smoothing`
 * times as far along each edge to make room. At `smoothing = 0` the transitions
 * vanish and the corner IS the tangent arc; at `smoothing = 1` the arc vanishes
 * and the two transitions meet at the apex.
 *
 * That construction was previously written for RIGHT ANGLES ONLY (an arc
 * measure of `90 · (1 − cs)` degrees and a `√2` that is really `2 · sin(α/2)`),
 * which is why polygons and stars used to get a different, cruder corner: a
 * plain arc with its Bézier handles LENGTHENED by `1 + smoothing`. That
 * approximation is gone. Everything below is stated in terms of `α`, so a
 * hexagon's 120° corner and a star's spike are the same corner as a
 * rectangle's, drawn at their own angles.
 *
 * ## The budget
 *
 * A corner may consume at most its own share of each edge it sits on: the two
 * corners of an edge split it in proportion to what they ASK for, so a corner
 * that wants more than its share is reduced to it and the two meet at most
 * exactly. A radius past the budget is therefore genuinely reduced — a heavily
 * rounded rectangle becomes a clean capsule, rather than drawing a corner that
 * runs past the edge it sits on.
 *
 * ## Purity
 *
 * Pure, total and deterministic: no engine state, no scene lookups, no
 * allocation beyond the vertices returned. It is written to be TRANSCRIBED into
 * Rust rather than reinterpreted there.
 */

/** Lengths and angles below this are indistinguishable from zero. */
const EPSILON = 1e-9;

/** A corner to round: the vertex, its two neighbours, and what is asked of it. */
export interface CornerSpec {
  /** The contour point before the corner (the incoming edge's far end). */
  previous: Point;
  /** The corner vertex itself. */
  corner: Point;
  /** The contour point after the corner (the outgoing edge's far end). */
  next: Point;
  /** Requested corner radius. Negative or non-finite reads as `0` (sharp). */
  radius: number;
  /** Corner smoothing; clamped to `[0, 1]`, non-finite reads as `0`. */
  smoothing: number;
  /**
   * The most edge length this corner may consume on EACH side. Callers that
   * round a whole contour get this from {@link roundContourCorners}; a caller
   * rounding one isolated corner passes the room it knows the corner has.
   */
  budget: number;
}

function asRadius(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function asUnitInterval(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

/**
 * A length the construction can work with: finite, and long enough to be told
 * apart from zero. Anything else — including a NaN that fails every comparison
 * — leaves the corner sharp.
 */
function isUsableLength(value: number): boolean {
  return Number.isFinite(value) && value > EPSILON;
}

function vertex(
  x: number,
  y: number,
  handleIn: Point | null,
  handleOut: Point | null,
): PathVertex {
  return { x, y, handleIn, handleOut, vertexType: 'asymmetric' };
}

function straightVertex(x: number, y: number): PathVertex {
  return { x, y, handleIn: null, handleOut: null, vertexType: 'straight' };
}

/**
 * The corner's local frame: unit directions back along each edge, their
 * lengths, and the interior angle they meet at. `null` when the corner is
 * degenerate — a zero-length edge, collinear neighbours, or a collapsed spike
 * whose two edges leave along one ray — because none of those has a corner to
 * round and all of them must stay sharp.
 */
interface CornerFrame {
  /** Unit direction from the corner back toward `previous`. */
  eIn: Point;
  /** Unit direction from the corner toward `next`. */
  eOut: Point;
  /** Interior angle at the corner, in `(0, π)`. */
  alpha: number;
  /** `tan(alpha / 2)`, strictly positive. */
  tanHalfAlpha: number;
  /** `sin(alpha)`, strictly positive. */
  sinAlpha: number;
}

function cornerFrame(
  previous: Point,
  corner: Point,
  next: Point,
): CornerFrame | null {
  const inX = previous.x - corner.x;
  const inY = previous.y - corner.y;
  const outX = next.x - corner.x;
  const outY = next.y - corner.y;
  const lengthIn = Math.hypot(inX, inY);
  const lengthOut = Math.hypot(outX, outY);
  if (!isUsableLength(lengthIn) || !isUsableLength(lengthOut)) return null;

  const eIn = { x: inX / lengthIn, y: inY / lengthIn };
  const eOut = { x: outX / lengthOut, y: outY / lengthOut };
  const cosine = Math.max(-1, Math.min(1, eIn.x * eOut.x + eIn.y * eOut.y));
  const alpha = Math.acos(cosine);
  // Collinear (nothing to turn through) or a collapsed spike (no width to
  // turn in) — both stay sharp.
  if (alpha < EPSILON || Math.PI - alpha < EPSILON) return null;

  // For a unit pair, `|cross|` IS `sin(alpha)` and the half-angle identity
  // `tan(alpha/2) = sin(alpha) / (1 + cos(alpha))` reaches `tan` without going
  // through `acos` first — which is what keeps a right angle's setback exactly
  // the radius instead of a few ulps off it.
  const sinAlpha = Math.abs(eIn.x * eOut.y - eIn.y * eOut.x);
  return {
    eIn,
    eOut,
    alpha,
    tanHalfAlpha: sinAlpha / (1 + cosine),
    sinAlpha,
  };
}

/**
 * How far back along each edge a corner of `radius` WANTS to start, before any
 * budget applies: the tangent setback `radius / tan(α/2)`. `0` for a degenerate
 * corner or a zero radius, which is what makes such a corner claim no share of
 * the edges it sits on.
 */
export function cornerSetbackDemand(
  previous: Point,
  corner: Point,
  next: Point,
  radius: number,
): number {
  const frame = cornerFrame(previous, corner, next);
  if (frame === null) return 0;
  return asRadius(radius) / frame.tanHalfAlpha;
}

/**
 * The vertices that replace one corner, in traversal order, or `null` when the
 * corner must stay sharp (degenerate geometry, no radius, or no budget).
 *
 * The shape of the answer follows the smoothing:
 *
 * - **no smoothing** → two anchors, the arc's two tangent points;
 * - **partial smoothing** → four: the transition onset, the arc's two ends, and
 *   the transition outset;
 * - **full smoothing** → three, the arc having closed to a single apex.
 *
 * Every anchor next to a straight edge carries its handle ALONG that edge, so
 * the junction has zero curvature; the anchors bounding the arc carry the
 * cubic's `κ = (4/3)·tan(arcMeasure/4)` handles.
 */
export function roundedCornerVertices(spec: CornerSpec): PathVertex[] | null {
  const { previous, corner, next } = spec;
  const frame = cornerFrame(previous, corner, next);
  if (frame === null) return null;

  const { eIn, eOut, alpha, tanHalfAlpha, sinAlpha } = frame;
  const budget = asRadius(spec.budget);
  const setback = Math.min(asRadius(spec.radius) / tanHalfAlpha, budget);
  if (!isUsableLength(setback)) return null;

  const radius = setback * tanHalfAlpha;
  const turn = Math.PI - alpha;

  // Smoothing reaches `1 + smoothing` setbacks along each edge, so whatever the
  // budget has left over after the arc itself is the smoothing it can afford.
  const smoothing = Math.min(
    asUnitInterval(spec.smoothing),
    budget / setback - 1,
  );
  const tilt = smoothing > 0 ? (turn * smoothing) / 2 : 0;
  const reach = setback * (1 + Math.max(0, smoothing));

  const arcMeasure = turn - 2 * tilt;
  const kappa = (4 / 3) * Math.tan(arcMeasure / 4) * radius;

  // The arc's two ends, and its unit tangents there, resolved onto the corner's
  // own (eIn, eOut) pair. Both are symmetric about the corner's bisector, so
  // the outgoing side is the incoming side with the two directions exchanged.
  const alongArcEnd = (radius * (1 + Math.cos(alpha + tilt))) / sinAlpha;
  const acrossArcEnd = (radius * (1 - Math.cos(tilt))) / sinAlpha;
  const tangentAlong = -Math.sin(alpha + tilt) / sinAlpha;
  const tangentAcross = Math.sin(tilt) / sinAlpha;

  const combine = (along: number, across: number): Point => ({
    x: eIn.x * along + eOut.x * across,
    y: eIn.y * along + eOut.y * across,
  });
  const at = (along: number, across: number): Point => {
    const offset = combine(along, across);
    return { x: corner.x + offset.x, y: corner.y + offset.y };
  };

  if (tilt <= EPSILON) {
    // The plain tangent arc: the transitions have nothing to do, so the two
    // anchors ARE the tangent points and their handles are the arc cubic's.
    const entering = at(setback, 0);
    const leaving = at(0, setback);
    return [
      vertex(entering.x, entering.y, null, {
        x: -eIn.x * kappa,
        y: -eIn.y * kappa,
      }),
      vertex(
        leaving.x,
        leaving.y,
        { x: -eOut.x * kappa, y: -eOut.y * kappa },
        null,
      ),
    ];
  }

  // The transition from the straight edge to the arc onset, split so its first
  // two controls stay ON the edge: `a = 2b`, and `a + b + bridgeAlong` closes
  // the gap between where the corner starts and where the arc does. The
  // bridge's ACROSS component is `acrossArcEnd` again, not a second quantity:
  // `tan(tilt/2)·sin(tilt)` and `1 − cos(tilt)` are the same number.
  const bridgeAlong = radius * Math.tan(tilt / 2) * -tangentAlong;
  // A floating-point floor: the transition length is positive for every corner
  // this construction accepts, and clamping only absorbs the last few ulps.
  const transition = Math.max(0, ((reach - alongArcEnd - bridgeAlong) * 2) / 3);

  const onset = at(reach, 0);
  const outset = at(0, reach);
  const arcStart = at(alongArcEnd, acrossArcEnd);
  const arcEnd = at(acrossArcEnd, alongArcEnd);

  const onsetHandle = { x: -eIn.x * transition, y: -eIn.y * transition };
  const outsetHandle = { x: -eOut.x * transition, y: -eOut.y * transition };
  const arcStartIn = combine(bridgeAlong, -acrossArcEnd);
  const arcEndOut = combine(-acrossArcEnd, bridgeAlong);
  const arcStartOut = combine(tangentAlong * kappa, tangentAcross * kappa);
  const arcEndIn = combine(tangentAcross * kappa, tangentAlong * kappa);

  if (arcMeasure <= EPSILON) {
    // Full smoothing: the arc has closed, and its two ends are one apex whose
    // handles are already collinear.
    return [
      vertex(onset.x, onset.y, null, onsetHandle),
      vertex(arcStart.x, arcStart.y, arcStartIn, arcEndOut),
      vertex(outset.x, outset.y, outsetHandle, null),
    ];
  }

  return [
    vertex(onset.x, onset.y, null, onsetHandle),
    vertex(arcStart.x, arcStart.y, arcStartIn, arcStartOut),
    vertex(arcEnd.x, arcEnd.y, arcEndIn, arcEndOut),
    vertex(outset.x, outset.y, outsetHandle, null),
  ];
}

/**
 * How ONE edge is divided between the two corners at its ends: the portion
 * belonging to the corner at the NEAR end. The two split the edge in proportion
 * to what they ASK for — so a corner whose neighbour asks nothing may take the
 * whole edge — and halve it when neither asks.
 *
 * The far end's portion is deliberately left to the caller as the REMAINDER,
 * `length - shareOfEdge(length, near, far)`, rather than published as a second
 * call: computed that way the two portions add up to the edge exactly however
 * the division rounds, which is what stops two corners overlapping by an ulp.
 *
 * This is the single statement of the rule, and it is exported from the module
 * (though not from the package's barrel, having no reader outside the engine)
 * because it has a second reader. `allocateContourEdges` applies it around a
 * whole ring, where a corner has one radius and is bounded by the smaller of
 * its two shares. `roundedRectContour` applies it once per AXIS on the working
 * rectangle, where a corner is an ellipse spending its horizontal reach on its
 * horizontal edge and its vertical reach on its vertical one. Restating it
 * there instead would be a third policy, and a border would leave the edge its
 * own fill traces.
 *
 * `near` and `far` must be finite and non-negative — what a corner asks for,
 * after the reading that turns a negative or non-finite request into `0`.
 */
export function shareOfEdge(length: number, near: number, far: number): number {
  const total = near + far;
  return total > 0 ? (near / total) * length : length / 2;
}

/**
 * How each corner of a closed ring is allowed to spend the edges it sits on:
 * what it ASKS for along each edge, and the most it MAY have there.
 *
 * Edge `i` runs from corner `i` to corner `i + 1` and is divided by
 * {@link shareOfEdge}. A corner's own budget is the smaller of its two shares,
 * so it can never outgrow either edge it sits on. A ring too short to have
 * corners (fewer than three points) asks for and budgets nothing.
 */
function allocateContourEdges(
  points: readonly Point[],
  radii: readonly number[],
): { demands: number[]; budgets: number[] } {
  const count = points.length;
  if (count < 3) {
    const zeros = (): number[] => new Array<number>(count).fill(0);
    return { demands: zeros(), budgets: zeros() };
  }

  const demands: number[] = [];
  const edgeLengths: number[] = [];
  for (let index = 0; index < count; index++) {
    const previous = points[(index + count - 1) % count]!;
    const current = points[index]!;
    const next = points[(index + 1) % count]!;
    demands.push(
      cornerSetbackDemand(previous, current, next, radii[index] ?? 0),
    );
    edgeLengths.push(Math.hypot(next.x - current.x, next.y - current.y));
  }

  const shares: number[] = [];
  for (let index = 0; index < count; index++) {
    const here = demands[index]!;
    const there = demands[(index + 1) % count]!;
    shares.push(shareOfEdge(edgeLengths[index]!, here, there));
  }

  const budgets: number[] = [];
  for (let index = 0; index < count; index++) {
    // The corner's own share of the edge BEFORE it is whatever that edge did
    // not give to the corner at its far end.
    const previousEdge = (index + count - 1) % count;
    const incomingShare = edgeLengths[previousEdge]! - shares[previousEdge]!;
    budgets.push(Math.min(incomingShare, shares[index]!));
  }
  return { demands, budgets };
}

/**
 * The radius each corner of a closed ring ACTUALLY gets: what it asked for, or
 * as much of it as its share of the two adjacent edges affords, whichever is
 * smaller. Corners that cannot be rounded at all come back as `0`.
 *
 * This is published because a consumer may need the radius rather than the
 * contour, and working it out from the budget would mean restating the very
 * rule this kernel exists to state once. The renderer is that consumer: a box
 * without corner smoothing is painted as a Skia `RRect`, which carries
 * per-corner radii rather than a contour, and they have to be the radii this
 * ring rounds with — or the shape a click lands on and the shape drawn under it
 * are two different rectangles.
 *
 * A corner's setback and its radius differ by `tan(α/2)`, which is why this is
 * derived as the FRACTION of its demand the corner can afford rather than by
 * re-deriving the corner's frame: the fraction is the same in either unit.
 */
export function contourCornerRadii(
  points: readonly Point[],
  radii: readonly number[],
): number[] {
  const { demands, budgets } = allocateContourEdges(points, radii);
  return demands.map((demand, index) => {
    if (!isUsableLength(demand)) return 0;
    const setback = Math.min(demand, asRadius(budgets[index]!));
    if (!isUsableLength(setback)) return 0;
    return asRadius(radii[index] ?? 0) * (setback / demand);
  });
}

/**
 * Round every corner of a closed ring of contour points, giving each corner its
 * proportional share of the two edges it sits between.
 *
 * `radii[i]` belongs to `points[i]`; a shape family supplies the ring (a
 * rectangle puts its points at the box corners, a radial shape puts them on an
 * ellipse) and this applies the one corner construction to all of them. Corners
 * that cannot be rounded come back as single sharp vertices, so the ring always
 * survives as a closed contour.
 */
export function roundContourCorners(
  points: readonly Point[],
  radii: readonly number[],
  smoothing: number,
): PathVertex[] {
  const count = points.length;
  if (count === 0) return [];
  if (count < 3) {
    return points.map((point) => straightVertex(point.x, point.y));
  }

  const { budgets } = allocateContourEdges(points, radii);
  const vertices: PathVertex[] = [];
  for (let index = 0; index < count; index++) {
    const previous = points[(index + count - 1) % count]!;
    const current = points[index]!;
    const next = points[(index + 1) % count]!;
    const rounded = roundedCornerVertices({
      previous,
      corner: current,
      next,
      radius: radii[index] ?? 0,
      smoothing,
      budget: budgets[index]!,
    });
    if (rounded === null) {
      vertices.push(straightVertex(current.x, current.y));
    } else {
      vertices.push(...rounded);
    }
  }
  return vertices;
}
