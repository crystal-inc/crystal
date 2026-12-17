import type { PrototypeEasing } from '@repo/engine/nodes';

/**
 * The CSS timing curves the prototype's easings name, as cubic Béziers from
 * (0,0) to (1,1): `ease-in` is `cubic-bezier(0.42, 0, 1, 1)` and so on, so a
 * transition eases exactly as the same name does in CSS.
 */
const CURVES: Record<
  PrototypeEasing,
  readonly [number, number, number, number] | null
> = {
  linear: null,
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
};

/** Eased progress for linear progress `t` (clamped to 0..1). */
export function easeProgress(easing: PrototypeEasing, t: number): number {
  const x = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 1));
  const curve = CURVES[easing];
  if (!curve || x === 0 || x === 1) return x;
  const [x1, y1, x2, y2] = curve;
  // Solve bezierX(s) = x by bisection: monotone in s for these control points,
  // and 30 halvings put s within 1e-9 — far finer than a frame can show.
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (bezier(x1, x2, mid) < x) lo = mid;
    else hi = mid;
  }
  return bezier(y1, y2, (lo + hi) / 2);
}

function bezier(p1: number, p2: number, s: number): number {
  const inv = 1 - s;
  return 3 * inv * inv * s * p1 + 3 * inv * s * s * p2 + s * s * s;
}
