import type { CanvasQuad } from '../agentCanvasGeometry';
import type { GrowthFractionCurve } from './FrameGrowthAnimation';

export interface RankedBoard {
  readonly id: string;
  /** The settled quad; a growing board is ranked by its top `fraction` of it. */
  readonly quad: CanvasQuad;
}
type Axis = 'x' | 'y';
/** Polynomial coefficients, ascending, in time measured from a piece's start. */
type Poly = number[];
/** One linear term of a clipped key: the key is the minimum of `α + β·fraction`. */
type Term = readonly [alpha: number, beta: number];

const EPSILON = 1e-9;
const evaluate = (poly: readonly number[], s: number) =>
  poly.reduceRight((sum, c) => sum * s + c, 0);
// p(s + h), so each piece is solved near its own origin.
const shift = (poly: readonly number[], h: number): Poly => {
  const out = [...poly];
  for (let i = 0; i < out.length; i++)
    for (let j = out.length - 2; j >= i; j--) out[j]! += h * out[j + 1]!;
  return out;
};
const fractionPoly = (curve: GrowthFractionCurve | null, at: number): Poly =>
  curve && at < curve.end ? shift(curve.coefficients, at - curve.start) : [1];
const fractionAt = (curve: GrowthFractionCurve | null, t: number) =>
  curve && t < curve.end
    ? evaluate(curve.coefficients, Math.max(0, t - curve.start))
    : 1;

// clipQuadHeight keeps q0 and q1 and moves q2/q3 out from q1/q0 by the fraction.
const terms = (q: CanvasQuad, axis: Axis): readonly Term[] => [
  [Math.min(q[0][axis], q[1][axis]), 0],
  [q[1][axis], q[2][axis] - q[1][axis]],
  [q[0][axis], q[3][axis] - q[0][axis]],
];
const active = (all: readonly Term[], f: number) =>
  all.reduce((best, term) =>
    term[0] + term[1] * f < best[0] + best[1] * f ? term : best,
  );

/** Time at which a growing curve reaches `fraction` (it increases monotonically). */
const timeAtFraction = (
  curve: GrowthFractionCurve,
  fraction: number,
  from: number,
) => {
  let lo = Math.max(from, curve.start);
  let hi = curve.end;
  for (let i = 0; i < 64 && hi - lo > EPSILON; i++) {
    const mid = (lo + hi) / 2;
    if (fractionAt(curve, mid) < fraction) lo = mid;
    else hi = mid;
  }
  return hi;
};
// Times after `now` where the active term of either key changes.
const breakpoints = (
  q: CanvasQuad,
  curve: GrowthFractionCurve | null,
  now: number,
) => {
  if (!curve || now >= curve.end) return [];
  const f0 = fractionAt(curve, now);
  const times = [curve.end];
  for (const axis of ['x', 'y'] as const) {
    const all = terms(q, axis);
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        const [ai, bi] = all[i]!;
        const [aj, bj] = all[j]!;
        if (bi === bj) continue;
        const f = (aj - ai) / (bi - bj);
        if (f > f0 && f < 1) times.push(timeAtFraction(curve, f, now));
      }
  }
  return times;
};

/** Earliest `s ∈ [0, length]` at which `poly` falls below `bound`, or null. */
function firstBelow(poly: Poly, length: number, bound: number): number | null {
  const [, c1 = 0, c2 = 0, c3 = 0] = poly;
  const critical: number[] = [];
  // Roots of the derivative split the piece into monotone intervals.
  const a = 3 * c3;
  const b = 2 * c2;
  if (Math.abs(a) > 0) {
    const disc = b * b - 4 * a * c1;
    if (disc >= 0)
      critical.push(
        (-b - Math.sqrt(disc)) / (2 * a),
        (-b + Math.sqrt(disc)) / (2 * a),
      );
  } else if (b !== 0) critical.push(-c1 / b);
  const points = [
    0,
    ...critical.filter((s) => s > 0 && s < length).sort((x, y) => x - y),
    length,
  ];
  for (let i = 0; i < points.length; i++) {
    const end = points[i]!;
    if (evaluate(poly, end) >= bound) continue;
    if (i === 0) return 0;
    let lo = points[i - 1]!;
    let hi = end;
    for (let k = 0; k < 64 && hi - lo > EPSILON; k++) {
      const mid = (lo + hi) / 2;
      if (evaluate(poly, mid) < bound) hi = mid;
      else lo = mid;
    }
    return hi;
  }
  return null;
}
// Coefficients from the linear one up, as `slice(1)` leaves them.
const isZero = (rates: Poly, length: number) =>
  rates.every(
    (c, k) => Math.abs(c) * Math.max(1, length) ** (k + 1) <= EPSILON,
  );

/**
 * Earliest time after `now` at which `leaderId` stops being the topmost of
 * `boards` (clipped top, then left, then list order — a stable sort); Infinity
 * when it cannot. Only a growing board can overtake: clipped keys only decrease.
 */
export function nextTopmostChangeAt(
  boards: readonly RankedBoard[],
  leaderId: string,
  curve: (id: string) => GrowthFractionCurve | null,
  now: number,
): number {
  const leaderIndex = boards.findIndex((board) => board.id === leaderId);
  const leader = boards[leaderIndex];
  if (!leader) return Infinity;
  const leaderCurve = curve(leader.id);
  const leaderBreaks = breakpoints(leader.quad, leaderCurve, now);
  let earliest = Infinity;
  for (const [index, board] of boards.entries()) {
    const boardCurve = curve(board.id);
    if (index === leaderIndex || !boardCurve || now >= boardCurve.end) continue;
    const times = [
      ...new Set([
        now,
        ...leaderBreaks,
        ...breakpoints(board.quad, boardCurve, now),
      ]),
    ]
      .filter((t) => t >= now)
      .sort((a, b) => a - b);
    // The last time is when both have settled; its zero-length piece is the final order.
    for (let i = 0; i < times.length && times[i]! < earliest; i++) {
      const start = times[i]!;
      const length = i + 1 < times.length ? times[i + 1]! - start : 0;
      const fB = fractionPoly(boardCurve, start);
      const fL = fractionPoly(leaderCurve, start);
      const mid = start + length / 2;
      const difference = (axis: Axis): Poly => {
        const [aB, bB] = active(
          terms(board.quad, axis),
          fractionAt(boardCurve, mid),
        );
        const [aL, bL] = active(
          terms(leader.quad, axis),
          fractionAt(leaderCurve, mid),
        );
        const poly = Array.from(
          { length: 4 },
          (_, k) => bB * (fB[k] ?? 0) - bL * (fL[k] ?? 0),
        );
        poly[0]! += aB - aL;
        return poly;
      };
      const y = difference('y');
      // Tops tie only while both are still; the left edge, then list order, decides.
      const tied = isZero(y.slice(1), length) && Math.abs(y[0]!) <= EPSILON;
      const found = tied
        ? firstBelow(
            difference('x'),
            length,
            index < leaderIndex ? EPSILON : -EPSILON,
          )
        : firstBelow(y, length, -EPSILON);
      if (found !== null) {
        earliest = Math.min(earliest, start + found);
        break;
      }
    }
  }
  return earliest;
}
