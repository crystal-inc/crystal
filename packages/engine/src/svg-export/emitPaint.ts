import {
  rgbaToHex,
  sampleGradient,
  strokeScalarWidth,
  type Fill,
  type Stroke,
  type Paint,
  type ColorStop,
  type LinearGradientPaint,
  type RadialGradientPaint,
} from '@repo/paint';
import { fmt } from './format';
import type { SerializeContext } from './context';

/** A resolved paint reference (a hex color or a `url(#id)` gradient) plus the
 *  alpha the paint itself carries (folded into `fill-opacity`/`stroke-opacity`). */
interface PaintRef {
  value: string;
  alpha: number;
}

function stopsMarkup(stops: readonly ColorStop[], precision: number): string {
  return stops
    .map(
      (s) =>
        `<stop offset="${fmt(s.position, precision)}" stop-color="${rgbaToHex(s.color)}" stop-opacity="${fmt(s.color.a, precision)}"/>`,
    )
    .join('');
}

function linearGradientDef(id: string, paint: LinearGradientPaint, precision: number): string {
  // Reconstruct the gradient axis from the stored `angle` (degrees, SVG y-down)
  // — the inverse of svg-import's `atan2(dy, dx)`. objectBoundingBox space, so
  // the axis spans the element box regardless of size.
  const rad = (paint.angle * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const x1 = 0.5 - dx / 2;
  const y1 = 0.5 - dy / 2;
  const x2 = 0.5 + dx / 2;
  const y2 = 0.5 + dy / 2;
  return `<linearGradient id="${id}" x1="${fmt(x1, precision)}" y1="${fmt(y1, precision)}" x2="${fmt(x2, precision)}" y2="${fmt(y2, precision)}">${stopsMarkup(paint.stops, precision)}</linearGradient>`;
}

function radialGradientDef(id: string, paint: RadialGradientPaint, precision: number): string {
  const cx = paint.center.x;
  const cy = paint.center.y;
  const rx = paint.radius.x;
  const ry = paint.radius.y;
  // SVG `<radialGradient r>` is a single radius. For an elliptical radius,
  // scale the gradient's y-axis about the center via `gradientTransform`.
  let transform = '';
  if (rx > 0 && Math.abs(rx - ry) > 1e-6) {
    const sy = ry / rx;
    transform = ` gradientTransform="translate(0 ${fmt(cy * (1 - sy), precision)}) scale(1 ${fmt(sy, precision)})"`;
  }
  return `<radialGradient id="${id}" cx="${fmt(cx, precision)}" cy="${fmt(cy, precision)}" r="${fmt(rx, precision)}"${transform}>${stopsMarkup(paint.stops, precision)}</radialGradient>`;
}

/**
 * Resolve a `Paint` to a paint-reference. Gradients register a `<defs>` entry
 * and return a `url(#id)` ref. Angular / diamond gradients have no SVG
 * equivalent → flattened to the mid-stop solid + a `gradient-unsupported` note.
 * An image paint used as a fill isn't modeled in v1 (image NODES emit `<image>`
 * separately) → `null` (the layer is omitted).
 */
function resolvePaint(paint: Paint, ctx: SerializeContext): PaintRef | null {
  switch (paint.type) {
    case 'solid':
      return { value: rgbaToHex(paint.color), alpha: paint.color.a };
    case 'linear-gradient': {
      const id = ctx.nextId('grad');
      ctx.defs.push(linearGradientDef(id, paint, ctx.precision));
      return { value: `url(#${id})`, alpha: 1 };
    }
    case 'radial-gradient': {
      const id = ctx.nextId('grad');
      ctx.defs.push(radialGradientDef(id, paint, ctx.precision));
      return { value: `url(#${id})`, alpha: 1 };
    }
    case 'angular-gradient':
    case 'diamond-gradient': {
      ctx.report.add('gradient-unsupported', `${paint.type} flattened to a solid`);
      const mid = sampleGradient(paint.stops, 0.5);
      return { value: rgbaToHex(mid), alpha: mid.a };
    }
    case 'image':
      return null;
  }
}

/** Fill → `fill="…" fill-opacity="…"` attribute string, or `null` when the fill
 *  produces no paint (hidden or an unmodeled image fill). */
export function fillToAttrs(fill: Fill, ctx: SerializeContext): string | null {
  if (!fill.visible) return null;
  if (fill.blendMode && fill.blendMode !== 'normal') {
    ctx.report.add('blend-mode-unsupported', `fill blend mode "${fill.blendMode}" not applied`);
  }
  const ref = resolvePaint(fill.paint, ctx);
  if (!ref) return null;
  const alpha = ref.alpha * fill.opacity;
  const parts = [`fill="${ref.value}"`];
  if (alpha < 1) parts.push(`fill-opacity="${fmt(alpha, ctx.precision)}"`);
  return parts.join(' ');
}

/** Stroke → `stroke="…" stroke-width="…" stroke-opacity="…"` attribute string,
 *  or `null` when hidden / zero-width. SVG strokes are center-aligned, so
 *  inside/outside alignment is approximated + reported. */
export function strokeToAttrs(stroke: Stroke, ctx: SerializeContext): string | null {
  // TODO: Emit real per-side `stroke-width` (SVG has no native per-side stroke;
  // a per-side border exports as four path segments) after 4.7. For now the
  // effective scalar (max side) is emitted — uniform strokes are unaffected.
  const width = strokeScalarWidth(stroke.weight);
  if (!stroke.visible || width <= 0) return null;
  if (stroke.blendMode && stroke.blendMode !== 'normal') {
    ctx.report.add('blend-mode-unsupported', `stroke blend mode "${stroke.blendMode}" not applied`);
  }
  if (stroke.position !== 'center') {
    ctx.report.add(
      'stroke-alignment-approximated',
      `${stroke.position} stroke approximated as SVG center stroke`,
    );
  }
  const ref = resolvePaint(stroke.paint, ctx);
  if (!ref) return null;
  const alpha = ref.alpha * stroke.opacity;
  const parts = [`stroke="${ref.value}"`, `stroke-width="${fmt(width, ctx.precision)}"`];
  if (alpha < 1) parts.push(`stroke-opacity="${fmt(alpha, ctx.precision)}"`);
  if (stroke.dashPattern && stroke.dashPattern.length > 0) {
    parts.push(
      `stroke-dasharray="${stroke.dashPattern.map((n) => fmt(n, ctx.precision)).join(' ')}"`,
    );
    parts.push(`stroke-linecap="${stroke.dashCap ?? 'butt'}"`);
    if ((stroke.dashOffset ?? 0) !== 0) {
      parts.push(`stroke-dashoffset="${fmt(stroke.dashOffset!, ctx.precision)}"`);
    }
  }
  return parts.join(' ');
}
