/// <reference types="@figma/plugin-typings" />
import type { GradientTransform } from '../../paint';
import { figmaAffineToFlat6, flat6ToFigmaAffine } from '../../vocabulary/figma';

/**
 * A neutral 2×3 gradient transform (row-major flat-6, box → gradient-unit space)
 * IS a Figma `Transform` with the rows unflattened — both use the identical
 * `u(x, y) = row0 · (x, y, 1)` box→unit convention, so this is a pure reshape,
 * NOT a lossy re-projection. The flattening ORDER — the one thing drift here would
 * be invisible in — lives in `vocabulary/figma`, shared with Crystal's `.fig`
 * importer, which reads the same matrix out of the file format's six named fields.
 */
export function flatToFigmaTransform(t: GradientTransform): Transform {
  return flat6ToFigmaAffine(t) as Transform;
}

/** Inverse reshape: a Figma `Transform` back to the neutral flat-6. */
export function figmaTransformToFlat(t: Transform): GradientTransform {
  return figmaAffineToFlat6(t);
}

/**
 * Build the Figma `gradientTransform` for a LINEAR gradient at `angleDeg`.
 *
 * CSS angle convention: 0° points up, 90° points right, in a y-down space. The
 * matrix maps the node's normalized [0,1]² box so the gradient parameter
 * `u(x,y) = row0 · (x, y, 1)` runs 0→1 along the intended direction; the
 * perpendicular axis `v` uses `(-dy, dx)`.
 *
 * NOTE: this is a box-edge mapping — the endpoints land on the box edges along
 * the axis, so at off-axis corners `u` may fall outside [0,1]. That's the
 * simplification (not a magic-corner exact fit) and is acceptable for v1.
 */
export function angleToGradientTransform(angleDeg: number): Transform {
  const t = (angleDeg * Math.PI) / 180;
  const dx = Math.sin(t);
  const dy = -Math.cos(t);
  return [
    [dx, dy, 0.5 - 0.5 * (dx + dy)],
    [-dy, dx, 0.5 - 0.5 * (dx - dy)],
  ];
}

/**
 * Inverse of {@link angleToGradientTransform}: recover the CSS angle from row0
 * `[dx, dy, …]` of the gradient transform. Since `dx = sin θ` and `dy = -cos θ`,
 * `atan2(dx, -dy) = atan2(sin θ, cos θ) = θ`. Normalized to `[0, 360)`.
 */
export function gradientTransformToAngle(t: Transform): number {
  const dx = t[0][0];
  const dy = t[0][1];
  const deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}
