import { Container, Graphics, type BLEND_MODES } from 'pixi.js';
import type { BaseNode, Fill, Stroke } from '@repo/engine/nodes';
import { rgbaToPixi } from '@repo/engine';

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
    if (!fill.visible) continue;
    if (fill.blendMode) {
      graphics.blendMode = fill.blendMode as BLEND_MODES;
    }
    const { paint } = fill;
    if (paint.type === 'solid') {
      drawShape(graphics);
      graphics.fill({
        color: rgbaToPixi(paint.color),
        alpha: paint.color.a * fill.opacity,
      });
    } else if (paint.type === 'linear-gradient' || paint.type === 'radial-gradient') {
      // TODO: Implement PixiJS FillGradient when verifying exact API
      // Fallback: render first stop color
      const fallback = paint.stops[0]?.color ?? { r: 0, g: 0, b: 0, a: 1 };
      drawShape(graphics);
      graphics.fill({
        color: rgbaToPixi(fallback),
        alpha: fallback.a * fill.opacity,
      });
    }
    // angular/diamond gradients use CanvasPattern — requires shape-level integration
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
    if (stroke.blendMode) {
      graphics.blendMode = stroke.blendMode as BLEND_MODES;
    }
    const { paint } = stroke;
    const halfW = stroke.width / 2;
    const inset =
      stroke.position === 'inside' ? halfW :
      stroke.position === 'outside' ? -halfW :
      0;

    if (paint.type === 'solid') {
      drawShape(graphics, inset);
      graphics.stroke({
        color: rgbaToPixi(paint.color),
        width: stroke.width,
        alpha: paint.color.a * stroke.opacity,
      });
    } else if (paint.type === 'linear-gradient' || paint.type === 'radial-gradient') {
      // TODO: Implement PixiJS FillGradient when verifying exact API
      // Fallback: render first stop color
      const fallback = paint.stops[0]?.color ?? { r: 0, g: 0, b: 0, a: 1 };
      drawShape(graphics, inset);
      graphics.stroke({
        color: rgbaToPixi(fallback),
        width: stroke.width,
        alpha: fallback.a * stroke.opacity,
      });
    }
    // angular/diamond gradients use CanvasPattern — requires shape-level integration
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

  const mapped = radii.map((r) => Math.max(0, Math.min(r, Math.min(w, h) / 2)));
  const tl = mapped[0] ?? 0;
  const tr = mapped[1] ?? 0;
  const br = mapped[2] ?? 0;
  const bl = mapped[3] ?? 0;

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
