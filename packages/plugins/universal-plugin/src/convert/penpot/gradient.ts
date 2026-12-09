import type { GradientTransform } from '../../paint';

/** The four normalized [0,1] endpoints of a Penpot {@link import('@penpot/plugin-types').Gradient}. */
export interface PenpotGradientPoints {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

/**
 * The result of {@link gradientTransformToPenpotPoints}: the penpot handles PLUS a
 * converter-boundary loss report, mirroring {@link import('./strokeDash').PenpotDashResult}
 * and {@link import('./image').PenpotScaleResult}. `exact` is `false` when the
 * transform carried structure penpot's axis+implied-perpendicular model cannot hold
 * (shear, a non-orthonormal perpendicular, a collapsed axis) — so the loss is
 * REPORTED, never a silent reshape.
 */
export interface PenpotGradientPointsResult {
  points: PenpotGradientPoints;
  exact: boolean;
}

/** Per-element tolerance for the shear-detection round-trip (box-normalized values ~[0,1]). */
const GRADIENT_ROUND_TRIP_EPS = 1e-6;

/** The raw axis recovery — the box points on the gradient axis (`u = 0`/`u = 1`, baseline `v = 0`). */
function recoverPenpotPoints(t: GradientTransform): PenpotGradientPoints {
  const [m00, m01, m02, m10, m11, m12] = t;
  const det = m00 * m11 - m01 * m10;
  if (Math.abs(det) < 1e-9) {
    // A near-singular 2×2 (collapsed gradient) has no faithful axis — box diagonal.
    return { startX: 0.5, startY: 1, endX: 0.5, endY: 0 };
  }
  // (x, y) = M⁻¹ · ((u, v) − (m02, m12)); baseline v = 0.
  const boxPointAtU = (u: number): { x: number; y: number } => {
    const ru = u - m02;
    const rv = 0 - m12;
    return {
      x: (m11 * ru - m01 * rv) / det,
      y: (-m10 * ru + m00 * rv) / det,
    };
  };
  const s = boxPointAtU(0);
  const e = boxPointAtU(1);
  return { startX: s.x, startY: s.y, endX: e.x, endY: e.y };
}

/**
 * Map a full 2×3 gradient `transform` (box → gradient-unit space) to Penpot
 * start/end handles, REPORTING whether the map is faithful.
 *
 * Penpot's model is an axis + width with an IMPLIED perpendicular, so any SHEAR
 * (non-orthogonal `u`/`v`) or non-orthonormal perpendicular in the matrix is DROPPED.
 * The loss is detected MATH-AGNOSTICALLY: a faithful conversion round-trips —
 * `penpotPointsToGradientTransform(recoveredPoints) ≈ t` (per-element ε). When it
 * diverges, penpot-unrepresentable structure was dropped, so `exact` is `false`
 * (never a silent reshape); a collapsed gradient reports `exact: false` the same way.
 */
export function gradientTransformToPenpotPoints(
  t: GradientTransform,
): PenpotGradientPointsResult {
  const points = recoverPenpotPoints(t);
  const back = penpotPointsToGradientTransform(points);
  const exact = t.every(
    (v, i) => Math.abs(v - back[i]!) <= GRADIENT_ROUND_TRIP_EPS,
  );
  return { points, exact };
}

/**
 * Inverse of {@link gradientTransformToPenpotPoints}: build a (shear-free) 2×3
 * transform whose `u` axis runs `0 → 1` along `start → end`, with `v`
 * perpendicular. Penpot has no shear, so this is always orthogonal.
 */
export function penpotPointsToGradientTransform(
  p: PenpotGradientPoints,
): GradientTransform {
  const dx = p.endX - p.startX;
  const dy = p.endY - p.startY;
  const l2 = dx * dx + dy * dy || 1;
  // u(x,y) = ((x−sx)·dx + (y−sy)·dy) / |d|²  → row0
  const m00 = dx / l2;
  const m01 = dy / l2;
  const m02 = -(p.startX * dx + p.startY * dy) / l2;
  // v(x,y) = ((x−sx)·(−dy) + (y−sy)·dx) / |d|² → row1 (perpendicular)
  const m10 = -dy / l2;
  const m11 = dx / l2;
  const m12 = (p.startX * dy - p.startY * dx) / l2;
  return [m00, m01, m02, m10, m11, m12];
}

/**
 * Build the Penpot gradient endpoints for a gradient at `angleDeg`.
 *
 * Penpot's `startX/startY/endX/endY` are BOX-NORMALIZED to [0,1] (relative to the
 * shape's bounds — the `.d.ts` example uses `startX: 0.5, startY: 0, endX: 0.5,
 * endY: 1, width: 1`), so the mapping needs no shape size. CSS angle convention:
 * 0° points up, 90° points right, in a y-down space. The endpoints lie on the box
 * midline so the gradient runs 0→1 along the intended direction:
 *   - 0°  → start (0.5, 1), end (0.5, 0)  (bottom→top, pointing up)
 *   - 90° → start (0, 0.5), end (1, 0.5)  (left→right, pointing right)
 */
export function angleToPenpotPoints(angleDeg: number): PenpotGradientPoints {
  const t = (angleDeg * Math.PI) / 180;
  const dx = Math.sin(t);
  const dy = -Math.cos(t);
  return {
    startX: 0.5 - 0.5 * dx,
    startY: 0.5 - 0.5 * dy,
    endX: 0.5 + 0.5 * dx,
    endY: 0.5 + 0.5 * dy,
  };
}

/**
 * Inverse of {@link angleToPenpotPoints}: recover the CSS angle from a Penpot
 * gradient's endpoints. With `dx = endX - startX = sin θ` and
 * `dy = endY - startY = -cos θ`, `atan2(dx, -dy) = atan2(sin θ, cos θ) = θ`.
 * Normalized to `[0, 360)`.
 */
export function penpotPointsToAngle(p: PenpotGradientPoints): number {
  const dx = p.endX - p.startX;
  const dy = p.endY - p.startY;
  const deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}
