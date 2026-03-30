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
 * Compute smoothed-corner parameters for Figma-style squircle approximation.
 * Returns padding (how far from the corner the curve starts) and Bezier
 * control-point distances.
 */
function computeSmoothedCornerParams(
  r: number,
  s: number,
  maxArc: number,
): { p: number; a: number; b: number; c: number; d: number } {
  if (r <= 0) return { p: 0, a: 0, b: 0, c: 0, d: 0 };
  const p = Math.min((1 + s) * r, r + (maxArc - r) * s);
  const arcSection = r * Math.min(1, maxArc > r ? (maxArc - r) / r : 0);
  const a = arcSection * 0.2;
  const b = p * 0.1;
  const c = arcSection * 0.45;
  const d = (p - arcSection) * 0.65;
  return { p, a, b, c, d };
}

/**
 * Draw one smoothed corner using two cubic Bezier curves.
 *
 * The corner is at (cornerX, cornerY). flipH/flipV control orientation:
 *   TR: flipH=-1, flipV= 1
 *   BR: flipH=-1, flipV=-1
 *   BL: flipH= 1, flipV=-1
 *   TL: flipH= 1, flipV= 1
 *
 * The horizontal edge leads INTO the corner; the vertical edge leads OUT.
 */
function drawSmoothedCorner(
  g: Graphics,
  cornerX: number,
  cornerY: number,
  r: number,
  s: number,
  maxArcH: number,
  maxArcV: number,
  flipH: number,
  flipV: number,
): void {
  if (r <= 0) {
    g.lineTo(cornerX, cornerY);
    return;
  }

  const maxArc = Math.min(maxArcH, maxArcV);
  const params = computeSmoothedCornerParams(r, s, maxArc);
  const { p, a, b, c, d } = params;

  // cos/sin 45 degrees
  const cos45 = Math.cos(Math.PI / 4);
  const sin45 = Math.sin(Math.PI / 4);

  // Points along the horizontal approach edge (relative to corner, going away from corner)
  // startPoint is p away from corner on horizontal edge
  const startX = cornerX + flipH * p;
  const startY = cornerY;

  // arcStart is where the circular arc section would begin
  const arcStartX = cornerX + flipH * (p - d - b);
  const arcStartY = cornerY;

  // Apex — deepest point at 45 degrees
  const apexX = cornerX + flipH * r * (1 - cos45);
  const apexY = cornerY - flipV * r * (1 - sin45);

  // arcEnd on the vertical departure edge
  const arcEndX = cornerX;
  const arcEndY = cornerY - flipV * (p - d - b);

  // endPoint is p away from corner on vertical edge
  const endX = cornerX;
  const endY = cornerY - flipV * p;

  // Draw lineTo start point
  g.lineTo(startX, startY);

  // First bezier: startPoint -> apex
  g.bezierCurveTo(
    startX - flipH * b, startY,                     // cp1: slightly toward corner on horiz
    arcStartX - flipH * c, arcStartY,               // cp2: near arc start
    apexX, apexY,                                     // end: apex
  );

  // Second bezier: apex -> endPoint
  g.bezierCurveTo(
    cornerX, arcEndY + flipV * c,                    // cp1: near arc end on vert
    endX, endY + flipV * b,                          // cp2: slightly away from corner on vert
    endX, endY,                                       // end: endPoint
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
    // Smoothed path with Bezier corners
    const maxArcTop = w / 2;
    const maxArcRight = h / 2;
    const maxArcBottom = w / 2;
    const maxArcLeft = h / 2;

    g.moveTo(x + tl, y);

    // TR corner: approach from left on top edge, depart downward on right edge
    drawSmoothedCorner(g, x + w, y, tr, s, maxArcTop - tl, maxArcRight - br, -1, 1);

    // BR corner: approach from top on right edge, depart leftward on bottom edge
    drawSmoothedCorner(g, x + w, y + h, br, s, maxArcRight - tr, maxArcBottom - bl, -1, -1);

    // BL corner: approach from right on bottom edge, depart upward on left edge
    drawSmoothedCorner(g, x, y + h, bl, s, maxArcBottom - br, maxArcLeft - tl, 1, -1);

    // TL corner: approach from bottom on left edge, depart rightward on top edge
    drawSmoothedCorner(g, x, y, tl, s, maxArcLeft - bl, maxArcTop - tr, 1, 1);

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
  drawRoundedRect(g, 0, 0, width, height, cr);
}
