/** The four normalized [0,1] endpoints of a Penpot {@link import('@penpot/plugin-types').Gradient}. */
export interface PenpotGradientPoints {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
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
