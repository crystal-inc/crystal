import { Container, FillGradient, Graphics, Matrix, Texture, type BLEND_MODES } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import { rgbaToPixi, type Fill, type Stroke, type Paint, type LinearGradientPaint, type RadialGradientPaint, type ImagePaint, type ColorStop, type RGBA } from '@repo/paint';
import type { GradientPatternCache } from '../rendering/GradientPatternCache';
import type { ImageTextureCache } from '../traits/ImageTextureCache';

/** Neutral placeholder color (RGBA 0-1) drawn while an image fill loads. */
const IMAGE_PLACEHOLDER: RGBA = { r: 0.91, g: 0.91, b: 0.91, a: 1 };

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
  // Clamp + NaN-guard at the boundary with PixiJS — `FillGradient` calls
  // `CanvasGradient.addColorStop(offset, …)` under the hood, which throws
  // `IndexSizeError` for any offset outside [0, 1] (incl. floating-point
  // overshoot like 1.00191 from drag-driven stop editors). Engine /
  // importer code already clamps where possible; this is the last line
  // of defence so a bad position never bricks the render pipeline.
  return stops.map((s) => ({
    offset: Number.isFinite(s.position) ? Math.min(1, Math.max(0, s.position)) : 0,
    color: rgbaToPixi(s.color),
  }));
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
 * A representative solid color for a gradient/pattern paint — the first color
 * stop (the conventional "primary" color of the gradient). Used by the LOD
 * solid-fills path so a far-zoom-out fill renders as one flat color instead of
 * building a gradient/pattern texture. Returns `null` for solid paints (nothing
 * to flatten) and for empty/degenerate gradients (caller skips).
 */
export function representativeSolidColor(paint: Paint): RGBA | null {
  if (paint.type === 'solid') return null;
  // Image paints have no color data — flatten (at LOD, or when unresolved) to
  // the neutral placeholder color so a far-zoom-out / loading image is a flat
  // grey rather than nothing.
  if (paint.type === 'image') return IMAGE_PLACEHOLDER;
  return paint.stops[0]?.color ?? null;
}

/**
 * Compute the cover/contain scale + centering offset for an image of natural
 * size `(texW, texH)` painted into a `(width, height)` box. `cover` fills the
 * box (cropping overflow); `contain` fits inside (letterboxing). Returns the
 * uniform scale and the top-left offset to center the scaled image.
 */
function fitImage(
  texW: number,
  texH: number,
  width: number,
  height: number,
  mode: 'cover' | 'contain' | 'tile',
): { scale: number; offsetX: number; offsetY: number } {
  if (mode === 'tile') {
    // Natural pixels, anchored top-left (v1: no explicit repeat address mode).
    return { scale: 1, offsetX: 0, offsetY: 0 };
  }
  const sx = width / texW;
  const sy = height / texH;
  const scale = mode === 'cover' ? Math.max(sx, sy) : Math.min(sx, sy);
  const drawW = texW * scale;
  const drawH = texH * scale;
  return {
    scale,
    offsetX: (width - drawW) / 2,
    offsetY: (height - drawH) / 2,
  };
}

/**
 * Build the PixiJS fill matrix that maps a `texW × texH` texture into the node's
 * local `width × height` box according to the image paint's scale mode.
 */
function buildImageMatrix(
  texture: Texture,
  paint: ImagePaint,
  width: number,
  height: number,
): Matrix {
  const texW = texture.width || width;
  const texH = texture.height || height;
  const mode =
    paint.scaleMode === 'fit'
      ? 'contain'
      : paint.scaleMode === 'tile'
        ? 'tile'
        : 'cover'; // 'fill' and 'crop' both cover (crop rect not modeled in v1)
  const { scale, offsetX, offsetY } = fitImage(texW, texH, width, height, mode);
  return new Matrix(scale, 0, 0, scale, offsetX, offsetY);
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
  /**
   * LOD: when `true`, gradient/pattern paints render as their representative
   * solid color (the first stop) instead of building a gradient/pattern
   * texture. Set by the shape from `ctx.lodFlags.solidFills` (true only when
   * zoomed far out). Solid paints are unaffected.
   */
  flattenToSolid?: boolean;
  /**
   * Image-paint resolution seam. When present, an `ImagePaint` fill resolves its
   * `imageHash` to a texture via `cache.getOrLoad(hash, getImage, requestRender)`
   * and paints it with a scale-mode matrix; while the texture loads (or if the
   * bytes are missing) a neutral placeholder solid is drawn. Absent → image
   * fills fall back to the placeholder (no document image registry wired).
   */
  image?: {
    cache: ImageTextureCache;
    getImage: (hash: string) => Uint8Array | null;
    requestRender: () => void;
  };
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
  // LOD solid-fills: flatten a gradient/pattern to its representative color.
  if (patternOpts?.flattenToSolid && paint.type !== 'solid') {
    const solid = representativeSolidColor(paint);
    if (solid) {
      drawShape(g);
      g.fill({ color: rgbaToPixi(solid), alpha: solid.a * fill.opacity });
    }
    return;
  }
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
  } else if (paint.type === 'image') {
    drawImageFill(g, paint, fill.opacity, drawShape, patternOpts);
  }
}

/**
 * Paint an image fill: resolve the hash to a texture and fill the shape with it
 * (scale-mode matrix). While the texture loads or when no image seam is wired,
 * draw a neutral placeholder solid so the node reads as an image-in-progress
 * rather than nothing.
 */
function drawImageFill(
  g: Graphics,
  paint: ImagePaint,
  opacity: number,
  drawShape: (g: Graphics) => void,
  patternOpts?: PatternFillOptions,
): void {
  const texture = patternOpts?.image
    ? patternOpts.image.cache.getOrLoad(
        paint.imageHash,
        patternOpts.image.getImage,
        patternOpts.image.requestRender,
      )
    : null;

  if (texture) {
    const matrix = buildImageMatrix(
      texture,
      paint,
      patternOpts?.width ?? texture.width,
      patternOpts?.height ?? texture.height,
    );
    drawShape(g);
    g.fill({ texture, matrix, alpha: opacity, textureSpace: 'local' });
    return;
  }

  // Loading / unavailable → neutral placeholder solid.
  drawShape(g);
  g.fill({ color: rgbaToPixi(IMAGE_PLACEHOLDER), alpha: IMAGE_PLACEHOLDER.a * opacity });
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

  // LOD solid-fills: flatten a gradient/pattern stroke to its representative color.
  if (patternOpts?.flattenToSolid && paint.type !== 'solid') {
    const solid = representativeSolidColor(paint);
    if (solid) {
      drawShape(g, inset);
      g.stroke({ color: rgbaToPixi(solid), width: stroke.width, alpha: solid.a * stroke.opacity });
    }
    return;
  }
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
  } else if (paint.type === 'image') {
    // Image strokes aren't part of the v1 agent flow (set_image_fill sets
    // FILLS). Render a neutral placeholder so a programmatically-set image
    // stroke is visible rather than silently dropped.
    drawShape(g, inset);
    g.stroke({
      color: rgbaToPixi(IMAGE_PLACEHOLDER),
      width: stroke.width,
      alpha: IMAGE_PLACEHOLDER.a * stroke.opacity,
    });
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
 * When smoothing > 0, uses cubic Bezier curves for squircle corners.
 */
export function drawRoundedRect(
  g: Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: number | [number, number, number, number],
  smoothing: number,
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

  if (smoothing > 0) {
    // Budget per corner on each adjacent edge (proportional to radius)
    const edgeBudget = (r1: number, r2: number, len: number) => {
      const total = r1 + r2;
      return total <= 0 ? len / 2 : (r1 / total) * len;
    };

    const trParams = computeCornerParams(tr, smoothing, Math.min(edgeBudget(tr, tl, w), edgeBudget(tr, br, h)));
    const brParams = computeCornerParams(br, smoothing, Math.min(edgeBudget(br, tr, h), edgeBudget(br, bl, w)));
    const blParams = computeCornerParams(bl, smoothing, Math.min(edgeBudget(bl, br, w), edgeBudget(bl, tl, h)));
    const tlParams = computeCornerParams(tl, smoothing, Math.min(edgeBudget(tl, bl, h), edgeBudget(tl, tr, w)));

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
  container.scale.set(t.flipHorizontal ? -1 : 1, 1);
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

export interface DashedRoundedPathOptions {
  dash: number;
  gap: number;
  cornerRadius: number;
  color: number;
  thickness: number;
  /**
   * When set, `dash`, `gap`, `cornerRadius` and `thickness` are treated as
   * screen-space pixels and divided by this scale internally to produce
   * world-space units. Pass `viewport.scale` to make the outline keep a
   * constant visual size across zoom levels. Without it (default), values are
   * interpreted as world units.
   */
  viewportScale?: number;
}

function drawDashedSegment(
  g: Graphics,
  x1: number, y1: number,
  x2: number, y2: number,
  dash: number, gap: number,
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.sqrt(dx * dx + dy * dy);
  if (dist < 1) return;
  const ux = dx / dist;
  const uy = dy / dist;

  // Pattern: half-dash · gap · full-dash · gap · … · gap · half-dash
  // Two half-dashes equal one full dash → total = (N+1)·(dash+gap) scaled to
  // fit `dist`. Tapered ends keep the dashes near corner arcs visually small
  // so the corner reads as the dominant rounded shape.
  const period = dash + gap;
  const N = Math.max(0, Math.round(dist / period) - 1);
  const scale = dist / ((N + 1) * period);
  const fullDash = dash * scale;
  const halfDash = fullDash / 2;
  const gapLen = gap * scale;

  g.moveTo(x1, y1);
  g.lineTo(x1 + ux * halfDash, y1 + uy * halfDash);

  let pos = halfDash + gapLen;
  for (let i = 0; i < N; i++) {
    g.moveTo(x1 + ux * pos, y1 + uy * pos);
    g.lineTo(x1 + ux * (pos + fullDash), y1 + uy * (pos + fullDash));
    pos += fullDash + gapLen;
  }

  g.moveTo(x1 + ux * (dist - halfDash), y1 + uy * (dist - halfDash));
  g.lineTo(x2, y2);
}

/**
 * KAPPA = 4/3 · tan(π/8) — standard cubic-Bezier control-point offset for a
 * mathematically near-perfect 90° quarter-circle. Used in lieu of `arcTo`
 * (which tessellates with visible faceting at thin strokes / small radii).
 *
 * Optimized for 90° corners; both consumers (slice rect + component-set
 * union outline) are rectilinear so this is exact. For arbitrary corner
 * angles use 4/3 · tan(arcAngle / 4).
 */
const QUARTER_ARC_KAPPA = (4 / 3) * Math.tan(Math.PI / 8);

/**
 * Strokes a closed polygon with dashed straight edges joined by smooth
 * rounded corners (cubic Bezier). Each corner's radius is clamped to half the
 * shorter of its two adjacent edges. Strokes once at the end.
 *
 * Edge math is Euclidean so non-rectilinear polygons work too, but corner
 * smoothness is exact only for 90° corners (see `QUARTER_ARC_KAPPA`).
 */
export function drawDashedRoundedPath(
  g: Graphics,
  points: { x: number; y: number }[],
  opts: DashedRoundedPathOptions,
): void {
  const n = points.length;
  if (n < 3) return;
  const { color, viewportScale = 1 } = opts;
  const dash = opts.dash / viewportScale;
  const gap = opts.gap / viewportScale;
  const cornerRadius = opts.cornerRadius / viewportScale;
  const thickness = opts.thickness / viewportScale;

  // Precompute every corner's arc endpoints + radius. Each edge connects two
  // consecutive corners, so all arcs must be known before any edge can be emitted.
  const arcs = points.map((curr, i) => {
    const prev = points[(i - 1 + n) % n]!;
    const next = points[(i + 1) % n]!;
    const dxIn = curr.x - prev.x;
    const dyIn = curr.y - prev.y;
    const dxOut = next.x - curr.x;
    const dyOut = next.y - curr.y;
    const lenIn = Math.sqrt(dxIn * dxIn + dyIn * dyIn);
    const lenOut = Math.sqrt(dxOut * dxOut + dyOut * dyOut);
    const cr = Math.min(cornerRadius, lenIn / 2, lenOut / 2);
    return {
      start: { x: curr.x - (dxIn / lenIn) * cr, y: curr.y - (dyIn / lenIn) * cr },
      end: { x: curr.x + (dxOut / lenOut) * cr, y: curr.y + (dyOut / lenOut) * cr },
      cr,
    };
  });

  // Each corner sub-path is: tangent tail → bezier curve → tangent tail. Tails
  // extend by `tail` (thickness/2) along the adjacent edge direction, so they
  // overlap geometrically with the butt-capped half-dashes that meet the
  // corner. The overlap is collinear with the dash, so it merges invisibly
  // and there's no sideways protrusion — which is why this works where a
  // `cap: 'square'` on the entire stroke doesn't.
  const tail = thickness / 2;
  for (let i = 0; i < n; i++) {
    const corner = points[i]!;
    const arc = arcs[i]!;
    const nextArc = arcs[(i + 1) % n]!;
    const tailRatio = tail / arc.cr;

    g.moveTo(
      arc.start.x - tailRatio * (corner.x - arc.start.x),
      arc.start.y - tailRatio * (corner.y - arc.start.y),
    );
    g.lineTo(arc.start.x, arc.start.y);
    g.bezierCurveTo(
      arc.start.x + (corner.x - arc.start.x) * QUARTER_ARC_KAPPA,
      arc.start.y + (corner.y - arc.start.y) * QUARTER_ARC_KAPPA,
      arc.end.x + (corner.x - arc.end.x) * QUARTER_ARC_KAPPA,
      arc.end.y + (corner.y - arc.end.y) * QUARTER_ARC_KAPPA,
      arc.end.x,
      arc.end.y,
    );
    g.lineTo(
      arc.end.x + tailRatio * (arc.end.x - corner.x),
      arc.end.y + tailRatio * (arc.end.y - corner.y),
    );

    drawDashedSegment(g, arc.end.x, arc.end.y, nextArc.start.x, nextArc.start.y, dash, gap);
  }

  g.stroke({ color, width: thickness });
}

