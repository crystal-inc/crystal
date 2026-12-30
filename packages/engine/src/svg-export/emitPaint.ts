import { expandCornerValue, uniformValue } from '@repo/shared';
import {
  rgbaToHex,
  imageAdjustmentsAreNeutral,
  strokeScalarWidth,
  type Fill,
  type Stroke,
  type Paint,
  type ColorStop,
  type LinearGradientPaint,
  type RadialGradientPaint,
} from '@repo/paint';
import type { BaseNode } from '../nodes/types';
import { hasComponent } from '../nodes/guards';
import { getGeometryConfig } from '../nodes/typeConfig';
import { borderRegion, type RectCornerRadii } from '../geometry';
import { fmt } from './format';
import { imageRenderingAttr } from './imageRenderingAttr';
import { subPathsToPathD } from './emitPath';
import type { SerializeContext } from './context';
import { escapeXmlAttr } from './escapeXml';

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

function linearGradientDef(
  id: string,
  paint: LinearGradientPaint,
  precision: number,
  bounds?: SerializeContext['paintBounds'],
): string {
  // Reconstruct the gradient axis from the stored `angle` (degrees, SVG y-down):
  // the inverse of svg-import's `atan2(dy, dx)`. objectBoundingBox space, so
  // the axis spans the element box regardless of size.
  const rad = (paint.angle * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const x1 = 0.5 - dx / 2;
  const y1 = 0.5 - dy / 2;
  const x2 = 0.5 + dx / 2;
  const y2 = 0.5 + dy / 2;
  const space = bounds
    ? ` gradientUnits="userSpaceOnUse" gradientTransform="scale(${fmt(bounds.width, precision)} ${fmt(bounds.height, precision)})"`
    : '';
  return `<linearGradient id="${id}" x1="${fmt(x1, precision)}" y1="${fmt(y1, precision)}" x2="${fmt(x2, precision)}" y2="${fmt(y2, precision)}"${space}>${stopsMarkup(paint.stops, precision)}</linearGradient>`;
}

function radialGradientDef(
  id: string,
  paint: RadialGradientPaint,
  precision: number,
  bounds?: SerializeContext['paintBounds'],
): string {
  const cx = paint.center.x;
  const cy = paint.center.y;
  const rx = paint.radius.x;
  const ry = paint.radius.y;
  // SVG `<radialGradient r>` is a single radius. For an elliptical radius,
  // scale the gradient's y-axis about the center via `gradientTransform`.
  const transforms = bounds
    ? [
        `scale(${fmt(bounds.width, precision)} ${fmt(bounds.height, precision)})`,
      ]
    : [];
  if (rx > 0 && Math.abs(rx - ry) > 1e-6) {
    const sy = ry / rx;
    transforms.push(
      `translate(0 ${fmt(cy * (1 - sy), precision)}) scale(1 ${fmt(sy, precision)})`,
    );
  }
  const transform = transforms.length
    ? ` gradientTransform="${transforms.join(' ')}"`
    : '';
  const units = bounds ? ' gradientUnits="userSpaceOnUse"' : '';
  return `<radialGradient id="${id}" cx="${fmt(cx, precision)}" cy="${fmt(cy, precision)}" r="${fmt(rx, precision)}"${units}${transform}>${stopsMarkup(paint.stops, precision)}</radialGradient>`;
}

/**
 * Resolve a `Paint` to a paint-reference. Solid + linear/radial gradients are
 * FAITHFUL vector (a hex color or a `<defs>` `url(#id)` ref). Angular / diamond
 * gradients have no SVG vector equivalent and the pure engine can't bake them, so
 * the paint is DROPPED (`null`: the layer is omitted) + a per-node degradation
 * recorded (never-silent; not silently flattened to a representative solid). Image
 * fills use the same embeddable-resource resolver for every shape and text run.
 */
function resolvePaint(paint: Paint, ctx: SerializeContext): PaintRef | null {
  switch (paint.type) {
    case 'solid':
      return { value: rgbaToHex(paint.color), alpha: paint.color.a };
    case 'linear-gradient': {
      const id = ctx.nextId('grad');
      ctx.defs.push(
        linearGradientDef(id, paint, ctx.precision, ctx.paintBounds),
      );
      return { value: `url(#${id})`, alpha: 1 };
    }
    case 'radial-gradient': {
      const id = ctx.nextId('grad');
      ctx.defs.push(
        radialGradientDef(id, paint, ctx.precision, ctx.paintBounds),
      );
      return { value: `url(#${id})`, alpha: 1 };
    }
    case 'angular-gradient':
      ctx.addDegradation(
        'angular-gradient-flattened',
        'angular gradient dropped: no SVG vector equivalent',
      );
      return null;
    case 'diamond-gradient':
      ctx.addDegradation(
        'diamond-gradient-flattened',
        'diamond gradient dropped: no SVG vector equivalent',
      );
      return null;
    case 'program':
      ctx.addDegradation(
        'program-unsupported',
        'program fill dropped: no SVG vector equivalent',
      );
      return null;
    case 'image': {
      const src =
        ctx.image?.(paint.imageHash) ??
        (/^data:image\//i.test(paint.imageHash) ? paint.imageHash : null);
      if (!src) {
        ctx.addDegradation(
          'image-asset-missing',
          'Image Fill asset is unavailable',
        );
        return null;
      }
      if (!imageAdjustmentsAreNeutral(paint.adjustments))
        ctx.addDegradation(
          'image-attributes-dropped',
          'Image tone adjustments dropped',
        );
      const id = ctx.nextId('image-fill');
      const width = Math.max(1e-6, ctx.paintBounds?.width ?? 1),
        height = Math.max(1e-6, ctx.paintBounds?.height ?? 1);
      const fit =
        paint.scaleMode === 'fit' ? 'xMidYMid meet' : 'xMidYMid slice';
      const rendering = imageRenderingAttr(paint.scaling);
      let image = `<image href="${escapeXmlAttr(src)}" width="${fmt(width, ctx.precision)}" height="${fmt(height, ctx.precision)}" preserveAspectRatio="${fit}"${rendering}/>`;
      if (paint.scaleMode === 'crop' && paint.cropTransform) {
        const [a, b, tx, c, d, ty] = paint.cropTransform;
        const xs = [tx, tx + a, tx + b, tx + a + b];
        const ys = [ty, ty + c, ty + d, ty + c + d];
        const clamp = (v: number) => Math.max(0, Math.min(1, v));
        const left = clamp(Math.min(...xs)),
          top = clamp(Math.min(...ys));
        const cropWidth = clamp(Math.max(...xs)) - left,
          cropHeight = clamp(Math.max(...ys)) - top;
        if (cropWidth > 0 && cropHeight > 0)
          image = `<image href="${escapeXmlAttr(src)}" x="${fmt((-left * width) / cropWidth, ctx.precision)}" y="${fmt((-top * height) / cropHeight, ctx.precision)}" width="${fmt(width / cropWidth, ctx.precision)}" height="${fmt(height / cropHeight, ctx.precision)}" preserveAspectRatio="none"${rendering}/>`;
      }
      if (paint.scaleMode === 'tile')
        ctx.addDegradation(
          'image-attributes-dropped',
          'Image tile size needs intrinsic image geometry',
        );
      ctx.defs.push(
        `<pattern id="${id}" width="${fmt(width, ctx.precision)}" height="${fmt(height, ctx.precision)}" patternUnits="userSpaceOnUse">${image}</pattern>`,
      );
      return { value: `url(#${id})`, alpha: 1 };
    }
  }
}

/** Fill → `fill="…" fill-opacity="…"` attribute string, or `null` when the fill
 *  produces no paint (hidden or an unmodeled image fill). */
export function fillToAttrs(fill: Fill, ctx: SerializeContext): string | null {
  if (!fill.visible) return null;
  if (fill.blendMode && fill.blendMode !== 'normal') {
    ctx.addDegradation(
      'blend-mode-unsupported',
      `fill blend mode "${fill.blendMode}" not applied`,
    );
  }
  const ref = resolvePaint(fill.paint, ctx);
  if (!ref) return null;
  const alpha = ref.alpha * fill.opacity;
  const parts = [`fill="${ref.value}"`];
  if (alpha < 1) parts.push(`fill-opacity="${fmt(alpha, ctx.precision)}"`);
  return parts.join(' ');
}

/** Stroke → `stroke="…" stroke-width="…" stroke-opacity="…"` attribute string,
 *  or `null` when hidden / zero-width. SVG strokes are center-aligned; an
 *  inside/outside stroke is drawn centered (the geometry is present, just offset):
 *  a still-drawn approximation. Never-silent: the alignment loss is REPORTED as
 *  an `approximated` outcome (the element is DRAWN, but not exact), distinct from a
 *  faithful `vector`. */
export function strokeToAttrs(
  stroke: Stroke,
  ctx: SerializeContext,
): string | null {
  // Per-side strokes never reach here: `emitShapeBody` routes them to
  // `strokeBorderPathMarkup` (a filled even-odd border path). A uniform weight
  // reduces to its single value.
  const width = strokeScalarWidth(stroke.weight);
  if (!stroke.visible || width <= 0) return null;
  if (stroke.position !== 'center') {
    ctx.addDegradation(
      'stroke-alignment-approximated',
      `${stroke.position} stroke approximated as SVG center stroke`,
      'approximated',
    );
  }
  if (stroke.blendMode && stroke.blendMode !== 'normal') {
    ctx.addDegradation(
      'blend-mode-unsupported',
      `stroke blend mode "${stroke.blendMode}" not applied`,
    );
  }
  const ref = resolvePaint(stroke.paint, ctx);
  if (!ref) return null;
  const alpha = ref.alpha * stroke.opacity;
  const parts = [
    `stroke="${ref.value}"`,
    `stroke-width="${fmt(width, ctx.precision)}"`,
  ];
  if (alpha < 1) parts.push(`stroke-opacity="${fmt(alpha, ctx.precision)}"`);
  if (stroke.dashPattern && stroke.dashPattern.length > 0) {
    parts.push(
      `stroke-dasharray="${stroke.dashPattern.map((n) => fmt(n, ctx.precision)).join(' ')}"`,
    );
    parts.push(`stroke-linecap="${stroke.dashCap ?? 'butt'}"`);
    if ((stroke.dashOffset ?? 0) !== 0) {
      parts.push(
        `stroke-dashoffset="${fmt(stroke.dashOffset!, ctx.precision)}"`,
      );
    }
  }
  return parts.join(' ');
}

/** The rect's own canonical radii as `RectCornerRadii`. */
function rectCornerRadii(node: BaseNode): RectCornerRadii {
  const radius = hasComponent(node, 'cornerRadius')
    ? node.components.cornerRadius.cornerRadius
    : uniformValue(0);
  return expandCornerValue(radius);
}

/**
 * A PER-SIDE stroke's border as a self-contained filled even-odd `<path>`: the
 * SAME `borderRegion` `[outer, inner]` contour render-core fills, so the SVG
 * export matches the render instead of collapsing a per-side border to one
 * scalar `stroke-width`. Returns `null` for a uniform stroke, a hidden /
 * empty-weight stroke, or a non-rect node (per-side stroke is rect-only). The
 * stroke's dash pattern is not applied to the filled border (deferred to the
 * per-side format work); alignment lives in the contour itself, so no
 * approximation report is needed.
 */
export function strokeBorderPathMarkup(
  node: BaseNode,
  stroke: Stroke,
  ctx: SerializeContext,
): string | null {
  if (stroke.weight.kind !== 'per-side') return null;
  if (!stroke.visible) return null;
  if (getGeometryConfig(node).primitive !== 'rect') return null;

  const t = node.components.transform;
  const contour = borderRegion(
    { width: t.width, height: t.height },
    rectCornerRadii(node),
    stroke.weight,
    stroke.position,
  );
  if (contour.length === 0) return null;

  const ref = resolvePaint(stroke.paint, ctx);
  if (!ref) return null;
  if (stroke.blendMode && stroke.blendMode !== 'normal') {
    ctx.addDegradation(
      'blend-mode-unsupported',
      `stroke blend mode "${stroke.blendMode}" not applied`,
    );
  }

  const d = subPathsToPathD(contour, ctx.precision);
  const alpha = ref.alpha * stroke.opacity;
  const parts = [`<path d="${d}" fill="${ref.value}" fill-rule="evenodd"`];
  if (alpha < 1) parts.push(`fill-opacity="${fmt(alpha, ctx.precision)}"`);
  return `${parts.join(' ')}/>`;
}
