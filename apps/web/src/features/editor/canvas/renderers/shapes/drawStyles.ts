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
 * Draw a rounded rectangle path supporting per-corner radii.
 * Radii order: [TL, TR, BR, BL].
 */
export function drawRoundedRect(
  g: Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: number | [number, number, number, number],
): void {
  if (!Array.isArray(radii)) {
    g.roundRect(x, y, w, h, radii);
    return;
  }

  const [tl, tr, br, bl] = radii.map((r) => Math.max(0, Math.min(r, Math.min(w, h) / 2)));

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
 * Set up a shape container with common properties from a node.
 */
export function setupContainer(container: Container, node: BaseNode): void {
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
 * Update a shape container's common properties from a node.
 */
export function updateContainer(container: Container, node: BaseNode): void {
  const t = node.components.transform;
  const a = node.components.appearance;
  container.pivot.set(t.width / 2, t.height / 2);
  container.position.set(t.x + t.width / 2, t.y + t.height / 2);
  container.rotation = (t.rotation * Math.PI) / 180;
  container.alpha = a.opacity;
  container.visible = a.visible;
  applyBlendMode(container, node);
}

/**
 * Draw fills and strokes for a rectangular shape (rect, image, etc.).
 * Respects cornerRadius from components.
 */
export function drawRectFillsAndStrokes(graphics: Graphics, node: BaseNode): void {
  graphics.clear();
  const { width, height } = node.components.transform;
  const fills = node.components.fills?.fills ?? [];
  const strokes = node.components.strokes?.strokes ?? [];
  const cr = node.components.cornerRadius?.cornerRadius ?? 0;

  drawFills(graphics, fills, (g) => {
    drawRoundedRect(g, 0, 0, width, height, cr);
  });

  drawStrokes(graphics, strokes, (g, inset) => {
    drawRoundedRect(g, inset, inset, width - inset * 2, height - inset * 2, insetRadii(cr, inset));
  });
}
