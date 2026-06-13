import type { FigmaMatrix } from './parseFigFile';

/**
 * Figma stores a gradient's geometry as a 2×3 affine `transform` that maps the
 * node's NORMALIZED [0,1]² box space INTO the gradient's parametric unit space
 * (the gradient runs along x: 0 → 1). To recover the gradient's handles in box
 * space we apply the INVERSE of that matrix to the unit handles.
 *
 * Matrix convention matches `convertTransform`: row-major, a point maps via
 *   x' = m00·px + m01·py + m02
 *   y' = m10·px + m11·py + m12
 *
 * Our engine paint model can't express a gradient's full handle triplet:
 * `LinearGradientPaint` carries only an `angle`, and radial/diamond carry an
 * axis-aligned `center` + `radius`. So we project the recovered handles down to
 * what the model holds. For the identity transform this reproduces the previous
 * hardcoded defaults (angle 0, center {0.5,0.5}, radius {0.5,0.5}); for any real
 * Figma gradient it recovers the authored orientation / position / scale.
 */

export interface Vec2 {
  x: number;
  y: number;
}

/** Invert a 2×3 affine matrix (treated as 3×3 with bottom row [0,0,1]). */
export function invert2x3(m: FigmaMatrix): FigmaMatrix | null {
  const det = m.m00 * m.m11 - m.m01 * m.m10;
  if (Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  return {
    m00: m.m11 * inv,
    m01: -m.m01 * inv,
    m02: (m.m01 * m.m12 - m.m02 * m.m11) * inv,
    m10: -m.m10 * inv,
    m11: m.m00 * inv,
    m12: (m.m02 * m.m10 - m.m00 * m.m12) * inv,
  };
}

/** Apply a 2×3 affine matrix to a point. */
export function apply2x3(m: FigmaMatrix, x: number, y: number): Vec2 {
  return {
    x: m.m00 * x + m.m01 * y + m.m02,
    y: m.m10 * x + m.m11 * y + m.m12,
  };
}

/**
 * Linear-gradient angle (degrees) in the renderer's screen-space convention:
 * 0° = left→right, 90° = top→bottom (matches `helpers.ts buildLinearGradient`,
 * which reconstructs the line as (cos, sin) with y pointing down).
 *
 * The gradient line spans the unit handles (0, 0.5) → (1, 0.5) in gradient
 * space; in box space its direction is inverse(transform) applied to those two
 * points, subtracted. A mirrored transform (negative determinant) correctly
 * reverses the direction — we compute the real inverse points rather than a
 * det-free shortcut so that sign is preserved.
 */
export function linearAngleFromTransform(transform: FigmaMatrix): number {
  const inv = invert2x3(transform);
  if (!inv) return 0;
  const start = apply2x3(inv, 0, 0.5);
  const end = apply2x3(inv, 1, 0.5);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (Math.abs(dx) < 1e-12 && Math.abs(dy) < 1e-12) return 0;
  return (Math.atan2(dy, dx) * 180) / Math.PI;
}

/**
 * Axis-aligned center + radius (normalized [0,1] to the box) for radial/diamond
 * gradients. The gradient is a unit circle centered at (0.5, 0.5) with axis
 * handles at (1, 0.5) and (0.5, 1); we map all three back to box space and take
 * the half-axis lengths. The engine can't represent a rotated/sheared radial,
 * so this is the closest axis-aligned approximation (exact when unrotated).
 */
export function radialGeometryFromTransform(transform: FigmaMatrix): {
  center: Vec2;
  radius: Vec2;
} {
  const inv = invert2x3(transform);
  if (!inv) return { center: { x: 0.5, y: 0.5 }, radius: { x: 0.5, y: 0.5 } };
  const center = apply2x3(inv, 0.5, 0.5);
  const edgeX = apply2x3(inv, 1, 0.5);
  const edgeY = apply2x3(inv, 0.5, 1);
  const rx = Math.hypot(edgeX.x - center.x, edgeX.y - center.y);
  const ry = Math.hypot(edgeY.x - center.x, edgeY.y - center.y);
  return { center, radius: { x: rx, y: ry } };
}

/**
 * Center (normalized [0,1]) + sweep-offset angle (degrees) for an angular
 * gradient. Center comes from mapping the gradient origin back to box space;
 * the offset angle uses the same direction derivation as the linear case.
 */
export function angularGeometryFromTransform(transform: FigmaMatrix): {
  center: Vec2;
  angle: number;
} {
  const inv = invert2x3(transform);
  if (!inv) return { center: { x: 0.5, y: 0.5 }, angle: 0 };
  const center = apply2x3(inv, 0.5, 0.5);
  return { center, angle: linearAngleFromTransform(transform) };
}
