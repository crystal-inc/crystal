import { Container, FillGradient, Graphics, type BLEND_MODES } from 'pixi.js';
import type { BaseNode, Fill, Stroke } from '@repo/engine/nodes';
import type { LinearGradientPaint, RadialGradientPaint, ColorStop } from '@repo/engine';
import { rgbaToPixi } from '@repo/engine';
import type { GradientPatternCache } from '../rendering/GradientPatternCache';

/**
 * Group fills/strokes by blendMode so each group can be drawn into a
 * separate Graphics instance (PixiJS blendMode is per-display-object).
 */
function groupByBlendMode<T extends { blendMode?: string; visible: boolean }>(
  items: T[],
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    if (!item.visible) continue;
    const mode = item.blendMode ?? 'normal';
    let group = groups.get(mode);
    if (!group) {
      group = [];
      groups.set(mode, group);
    }
    group.push(item);
  }
  return groups;
}

function stopsToColorStops(stops: ColorStop[]): { offset: number; color: number }[] {
  return stops.map((s) => ({ offset: s.position, color: rgbaToPixi(s.color) }));
}

function buildLinearGradient(paint: LinearGradientPaint): FillGradient {
  const rad = (paint.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return new FillGradient({
    type: 'linear',
    start: { x: 0.5 - cos * 0.5, y: 0.5 - sin * 0.5 },
    end: { x: 0.5 + cos * 0.5, y: 0.5 + sin * 0.5 },
    colorStops: stopsToColorStops(paint.stops),
    textureSpace: 'local',
  });
}

function buildRadialGradient(paint: RadialGradientPaint): FillGradient {
  const scaleY = paint.radius.y / (paint.radius.x || 0.001);
  return new FillGradient({
    type: 'radial',
    center: { x: paint.center.x, y: paint.center.y },
    innerRadius: 0,
    outerCenter: { x: paint.center.x, y: paint.center.y },
    outerRadius: paint.radius.x,
    scale: scaleY,
    colorStops: stopsToColorStops(paint.stops),
    textureSpace: 'local',
  });
}

/**
 * Draw all visible fills onto a Graphics object using the given shape callback.
 * The shape callback should call graphics path commands (roundRect, ellipse, etc.)
 * WITHOUT calling fill/stroke — this function handles that.
 */
export interface PatternFillOptions {
  patternCache: GradientPatternCache;
  width: number;
  height: number;
}

export function drawFills(
  graphics: Graphics,
  fills: Fill[],
  drawShape: (g: Graphics) => void,
  patternOpts?: PatternFillOptions,
): void {
  const groups = groupByBlendMode(fills);

  if (groups.size <= 1) {
    for (const [mode, group] of groups) {
      graphics.blendMode = mode as BLEND_MODES;
      for (const fill of group) {
        drawFill(graphics, fill, drawShape, patternOpts);
      }
    }
  } else {
    for (const [mode, group] of groups) {
      const child = new Graphics();
      child.blendMode = mode as BLEND_MODES;
      for (const fill of group) {
        drawFill(child, fill, drawShape, patternOpts);
      }
      graphics.addChild(child);
    }
  }
}

function drawFill(
  g: Graphics,
  fill: Fill,
  drawShape: (g: Graphics) => void,
  patternOpts?: PatternFillOptions,
): void {
  const { paint } = fill;
  if (paint.type === 'solid') {
    drawShape(g);
    g.fill({
      color: rgbaToPixi(paint.color),
      alpha: paint.color.a * fill.opacity,
    });
  } else if (paint.type === 'linear-gradient') {
    const gradient = buildLinearGradient(paint);
    drawShape(g);
    g.fill({ fill: gradient, alpha: fill.opacity });
  } else if (paint.type === 'radial-gradient') {
    const gradient = buildRadialGradient(paint);
    drawShape(g);
    g.fill({ fill: gradient, alpha: fill.opacity });
  } else if (
    (paint.type === 'angular-gradient' || paint.type === 'diamond-gradient') &&
    patternOpts
  ) {
    const texture = patternOpts.patternCache.getOrCreate(
      paint,
      patternOpts.width,
      patternOpts.height,
    );
    if (texture) {
      drawShape(g);
      g.fill({ texture, alpha: fill.opacity, textureSpace: 'local' });
    }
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
  patternOpts?: PatternFillOptions,
): void {
  const groups = groupByBlendMode(strokes);

  if (groups.size <= 1) {
    for (const [mode, group] of groups) {
      graphics.blendMode = mode as BLEND_MODES;
      for (const stroke of group) {
        drawStroke(graphics, stroke, drawShape, patternOpts);
      }
    }
  } else {
    for (const [mode, group] of groups) {
      const child = new Graphics();
      child.blendMode = mode as BLEND_MODES;
      for (const stroke of group) {
        drawStroke(child, stroke, drawShape, patternOpts);
      }
      graphics.addChild(child);
    }
  }
}

function drawStroke(
  g: Graphics,
  stroke: Stroke,
  drawShape: (g: Graphics, inset: number) => void,
  patternOpts?: PatternFillOptions,
): void {
  const { paint } = stroke;
  const halfW = stroke.width / 2;
  const inset =
    stroke.position === 'inside' ? halfW :
    stroke.position === 'outside' ? -halfW :
    0;

  if (paint.type === 'solid') {
    drawShape(g, inset);
    g.stroke({
      color: rgbaToPixi(paint.color),
      width: stroke.width,
      alpha: paint.color.a * stroke.opacity,
    });
  } else if (paint.type === 'linear-gradient') {
    const gradient = buildLinearGradient(paint);
    drawShape(g, inset);
    g.stroke({ fill: gradient, width: stroke.width, alpha: stroke.opacity });
  } else if (paint.type === 'radial-gradient') {
    const gradient = buildRadialGradient(paint);
    drawShape(g, inset);
    g.stroke({ fill: gradient, width: stroke.width, alpha: stroke.opacity });
  } else if (
    (paint.type === 'angular-gradient' || paint.type === 'diamond-gradient') &&
    patternOpts
  ) {
    const texture = patternOpts.patternCache.getOrCreate(
      paint,
      patternOpts.width,
      patternOpts.height,
    );
    if (texture) {
      drawShape(g, inset);
      g.stroke({ texture, width: stroke.width, alpha: stroke.opacity, textureSpace: 'local' });
    }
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
