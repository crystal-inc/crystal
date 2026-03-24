import { Container, Graphics } from 'pixi.js';
import type { Fill, Stroke, NodeStyles } from '@/types/nodes/styles';
import type { SceneNode } from '@repo/engine/nodes';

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
 * Apply blendMode from styles to a Pixi container.
 */
export function applyBlendMode(
  target: { blendMode: string },
  styles: NodeStyles,
): void {
  target.blendMode = styles.blendMode ?? 'normal';
}

/**
 * Set up a shape container with common properties from a node.
 */
export function setupContainer(container: Container, node: SceneNode): void {
  container.label = node.id;
  container.pivot.set(node.width / 2, node.height / 2);
  container.position.set(node.x + node.width / 2, node.y + node.height / 2);
  container.rotation = (node.rotation * Math.PI) / 180;
  container.alpha = node.opacity;
  container.visible = node.visible;
  applyBlendMode(container, node.styles);
}

/**
 * Update a shape container's common properties from a node.
 */
export function updateContainer(container: Container, node: SceneNode): void {
  container.pivot.set(node.width / 2, node.height / 2);
  container.position.set(node.x + node.width / 2, node.y + node.height / 2);
  container.rotation = (node.rotation * Math.PI) / 180;
  container.alpha = node.opacity;
  container.visible = node.visible;
  applyBlendMode(container, node.styles);
}

/**
 * Draw fills and strokes for a rectangular shape (rect, image, etc.).
 * Respects cornerRadius from styles.
 */
export function drawRectFillsAndStrokes(graphics: Graphics, node: SceneNode): void {
  graphics.clear();
  const cr = node.styles.cornerRadius;

  drawFills(graphics, node.styles.fills, (g) => {
    drawRoundedRect(g, 0, 0, node.width, node.height, cr);
  });

  drawStrokes(graphics, node.styles.strokes, (g, inset) => {
    drawRoundedRect(g, inset, inset, node.width - inset * 2, node.height - inset * 2, insetRadii(cr, inset));
  });
}
