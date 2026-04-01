import { Container, Graphics } from 'pixi.js';
import type { BaseNode, Fill, Stroke } from '@repo/engine/nodes';

/**
 * Draw all visible fills onto a Graphics object using the given shape callback.
 * The shape callback should call graphics path commands (roundRect, ellipse, etc.)
 * WITHOUT calling fill/stroke — this function handles that.
 */
export function drawFills(
  graphics: Graphics,
  fills: Fill[],
  drawShape: (g: Graphics) => void,
): void {
  for (const fill of fills) {
    if (!fill.visible || fill.type === 'gradient') continue;
    drawShape(graphics);
    graphics.fill({ color: fill.color, alpha: fill.opacity });
  }
}

/**
 * Draw all visible strokes, respecting position (inside/center/outside).
 * For inside/outside, adjusts the shape path by half the stroke width.
 */
export function drawStrokes(
  graphics: Graphics,
  strokes: Stroke[],
  drawShape: (g: Graphics, inset: number) => void,
): void {
  for (const stroke of strokes) {
    if (!stroke.visible) continue;
    const halfW = stroke.width / 2;
    const inset =
      stroke.position === 'inside' ? halfW :
      stroke.position === 'outside' ? -halfW :
      0;
    drawShape(graphics, inset);
    graphics.stroke({ color: stroke.color, width: stroke.width, alpha: stroke.opacity });
  }
}

/**
 * Inset/outset corner radii by a given amount (for stroke positioning).
 */
export function insetRadii(
  cr: number | [number, number, number, number],
  inset: number,
): number | [number, number, number, number] {
  if (!Array.isArray(cr)) return Math.max(0, cr - inset);
  return cr.map((r) => Math.max(0, r - inset)) as [number, number, number, number];
}

/**
 * Figma corner-smoothing parameters (reverse-engineered from figma-squircle).
 *
 * Each smoothed corner = Bezier transition → circular arc → Bezier transition.
 * Parameters a, b control the Bezier transition (zero-curvature onset),
 * c, d bridge the Bezier to the arc, and arcSectionLength is the arc's
 * projected edge consumption.
 */
interface CornerParams {
  a: number;
  b: number;
  c: number;
  d: number;
  p: number;
  arcMeasure: number;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function computeCornerParams(r: number, s: number, budget: number): CornerParams {
  if (r <= 0) return { a: 0, b: 0, c: 0, d: 0, p: 0, arcMeasure: 90 };

  const maxSmoothing = Math.max(0, budget / r - 1);
  const cs = Math.min(s, maxSmoothing);

  const p = Math.min((1 + cs) * r, budget);

  const arcMeasure = 90 * (1 - cs);
  const tiltAngle = 45 * cs;

  const arcSectionLength =
    Math.sin(toRadians(arcMeasure / 2)) * r * Math.SQRT2;
  const p3ToP4 = r * Math.tan(toRadians(tiltAngle / 2));

  const c = p3ToP4 * Math.cos(toRadians(tiltAngle));
  const d = c * Math.tan(toRadians(tiltAngle));
  const b = (p - arcSectionLength - c - d) / 3;
  const a = 2 * b;

  return { a, b, c, d, p, arcMeasure };
}

/**
 * Draw one smoothed corner (Bezier → arc → Bezier).
 *
 * Direction vectors define orientation for clockwise traversal (Y-down):
 *   TR: in=(1,0)   out=(0,1)
 *   BR: in=(0,1)   out=(-1,0)
 *   BL: in=(-1,0)  out=(0,-1)
 *   TL: in=(0,-1)  out=(1,0)
 */
function drawSmoothedCorner(
  g: Graphics,
  cornerX: number,
  cornerY: number,
  r: number,
  params: CornerParams,
  inDx: number,
  inDy: number,
  outDx: number,
  outDy: number,
): void {
  if (r <= 0) {
    g.lineTo(cornerX, cornerY);
    return;
  }

  const { a, b, c, d, p, arcMeasure } = params;

  // Start point: p before corner on incoming edge
  const startX = cornerX - inDx * p;
  const startY = cornerY - inDy * p;
  g.lineTo(startX, startY);

  // End point: p after corner on outgoing edge
  const endX = cornerX + outDx * p;
  const endY = cornerY + outDy * p;

  if (arcMeasure >= 90) {
    // No smoothing — plain quarter-circle arc
    g.arcTo(cornerX, cornerY, endX, endY, r);
    return;
  }

  // --- First Bezier: flat edge → arc onset ---
  // CP1 & CP2 are collinear with start along the edge (zero curvature at junction)
  const b1EndX = startX + inDx * (a + b + c) + outDx * d;
  const b1EndY = startY + inDy * (a + b + c) + outDy * d;
  g.bezierCurveTo(
    startX + inDx * a, startY + inDy * a,
    startX + inDx * (a + b), startY + inDy * (a + b),
    b1EndX, b1EndY,
  );

  // --- Circular arc section (approximated as cubic Bezier for smoothness) ---
  if (arcMeasure > 0.01) {
    const cx = cornerX + r * (outDx - inDx);
    const cy = cornerY + r * (outDy - inDy);

    const baseAngleIn = Math.atan2(-outDy, -outDx);
    let baseAngleOut = Math.atan2(inDy, inDx);
    if (baseAngleOut <= baseAngleIn) baseAngleOut += 2 * Math.PI;

    const tiltRad = toRadians((90 - arcMeasure) / 2);
    const arcStart = baseAngleIn + tiltRad;
    const arcEnd = baseAngleOut - tiltRad;
    const theta = arcEnd - arcStart;
    const kappa = (4 / 3) * Math.tan(theta / 4);

    const arcEndX = cx + r * Math.cos(arcEnd);
    const arcEndY = cy + r * Math.sin(arcEnd);

    // Tangent directions (perpendicular to radius, in arc direction)
    const t0x = -Math.sin(arcStart);
    const t0y = Math.cos(arcStart);
    const t1x = -Math.sin(arcEnd);
    const t1y = Math.cos(arcEnd);

    g.bezierCurveTo(
      b1EndX + kappa * r * t0x, b1EndY + kappa * r * t0y,
      arcEndX - kappa * r * t1x, arcEndY - kappa * r * t1y,
      arcEndX, arcEndY,
    );
  }

  // --- Second Bezier: arc → flat edge (mirror of first) ---
  // CP1 & CP2 are collinear with end along the outgoing edge
  g.bezierCurveTo(
    endX - outDx * (a + b), endY - outDy * (a + b),
    endX - outDx * a, endY - outDy * a,
    endX, endY,
  );
}

/**
 * Draw a rounded rectangle path supporting per-corner radii.
 * Radii order: [TL, TR, BR, BL].
 * When smoothing > 0, uses cubic Bezier curves for Figma-style squircle corners.
 */
export function drawRoundedRect(
  g: Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: number | [number, number, number, number],
  smoothing?: number,
): void {
  // Normalize to per-corner array
  const arr: [number, number, number, number] = Array.isArray(radii)
    ? radii
    : [radii, radii, radii, radii];

  const mapped = arr.map((r) => Math.max(0, Math.min(r, Math.min(w, h) / 2)));
  const tl = mapped[0] ?? 0;
  const tr = mapped[1] ?? 0;
  const br = mapped[2] ?? 0;
  const bl = mapped[3] ?? 0;

  const s = smoothing ?? 0;

  if (s > 0) {
    // Budget per corner on each adjacent edge (proportional to radius)
    const edgeBudget = (r1: number, r2: number, len: number) => {
      const total = r1 + r2;
      return total <= 0 ? len / 2 : (r1 / total) * len;
    };

    const trParams = computeCornerParams(tr, s, Math.min(edgeBudget(tr, tl, w), edgeBudget(tr, br, h)));
    const brParams = computeCornerParams(br, s, Math.min(edgeBudget(br, tr, h), edgeBudget(br, bl, w)));
    const blParams = computeCornerParams(bl, s, Math.min(edgeBudget(bl, br, w), edgeBudget(bl, tl, h)));
    const tlParams = computeCornerParams(tl, s, Math.min(edgeBudget(tl, bl, h), edgeBudget(tl, tr, w)));

    g.moveTo(x + tlParams.p, y);

    drawSmoothedCorner(g, x + w, y, tr, trParams, 1, 0, 0, 1);
    drawSmoothedCorner(g, x + w, y + h, br, brParams, 0, 1, -1, 0);
    drawSmoothedCorner(g, x, y + h, bl, blParams, -1, 0, 0, -1);
    drawSmoothedCorner(g, x, y, tl, tlParams, 0, -1, 1, 0);

    g.closePath();
    return;
  }

  // Standard arcTo path (smoothing is 0 or undefined)
  g.moveTo(x + tl, y);
  g.lineTo(x + w - tr, y);
  if (tr > 0) g.arcTo(x + w, y, x + w, y + tr, tr);
  else g.lineTo(x + w, y);

  g.lineTo(x + w, y + h - br);
  if (br > 0) g.arcTo(x + w, y + h, x + w - br, y + h, br);
  else g.lineTo(x + w, y + h);

  g.lineTo(x + bl, y + h);
  if (bl > 0) g.arcTo(x, y + h, x, y + h - bl, bl);
  else g.lineTo(x, y + h);

  g.lineTo(x, y + tl);
  if (tl > 0) g.arcTo(x, y, x + tl, y, tl);
  else g.lineTo(x, y);

  g.closePath();
}

/**
 * Apply blendMode from node appearance to a Pixi container.
 */
export function applyBlendMode(
  target: { blendMode: string },
  node: BaseNode,
): void {
  target.blendMode = node.components.appearance.blendMode ?? 'normal';
}

/**
 * Set position, rotation, alpha, and visibility on a container from a node's
 * transform and appearance components.
 */
export function applyTransform(container: Container, node: BaseNode): void {
  const t = node.components.transform;
  const a = node.components.appearance;
  container.label = node.id;
  container.pivot.set(t.width / 2, t.height / 2);
  container.position.set(t.x + t.width / 2, t.y + t.height / 2);
  container.rotation = (t.rotation * Math.PI) / 180;
  container.alpha = a.opacity;
  container.visible = a.visible;
  applyBlendMode(container, node);
}

/**
 * Draw a rect shape using the node's corner radius, if any.
 */
export function drawNodeRect(g: Graphics, node: BaseNode): void {
  const { width, height } = node.components.transform;
  const cr = node.components.cornerRadius?.cornerRadius ?? 0;
  const cs = node.components.cornerSmoothing?.cornerSmoothing ?? 0;
  drawRoundedRect(g, 0, 0, width, height, cr, cs);
}
