/// <reference types="@figma/plugin-typings" />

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
