import { expandCornerValue } from '@repo/shared';
import {
  BLEND_MODES,
  imageAdjustmentsAreNeutral,
  isProgramEffect,
  isProgramPaint,
  type BlendMode,
  type BuiltinEffect,
  type Fill,
  type ImagePaint,
} from '@repo/paint';
import type { BaseNode, ImageCropTransform } from '../nodes/types';
import { serializeNodeToSvg } from '../svg-export/serialize';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { drawnCornerRadii } from '../geometry/borderGeometry';
import {
  colorCss,
  cssString,
  escapeHtml,
  number,
  FILL_COLOR_VARIABLE,
} from './format';

export type Warn = (code: string, detail: string) => void;

/** The drawn corner radii as a CSS value; `'0'` when every corner is square. */
export function cornerCss(node: BaseNode): string {
  const corner = node.components.cornerRadius?.cornerRadius;
  if (!corner) return node.type === 'ellipse' ? '50%' : '0';
  const radii = Object.values(
    drawnCornerRadii(node.components.transform, expandCornerValue(corner)),
  ).map(number);
  return radii.every((value) => value === '0')
    ? '0'
    : radii.map((value) => `${value}px`).join(' ');
}

const KNOWN_BLEND_MODES: ReadonlySet<string> = new Set(BLEND_MODES);

/**
 * The stored blend mode as a CSS declaration. The value is document data any
 * Yjs writer can set, and it lands inside a `<style>` element or a `style`
 * attribute, so anything outside the `BlendMode` union is dropped with a
 * warning rather than written — the closed enumeration is the escaping.
 */
export function blendCss(mode: unknown, warn: Warn): string {
  if (!mode || mode === 'normal') return '';
  if (typeof mode !== 'string' || !KNOWN_BLEND_MODES.has(mode)) {
    warn('blend-mode-invalid', 'Unknown blend mode is omitted');
    return '';
  }
  return knownBlendCss(mode as BlendMode, warn);
}

function knownBlendCss(mode: BlendMode, warn: Warn): string {
  if (mode === 'normal') return '';
  if (mode === 'linear-burn' || mode === 'linear-dodge') {
    warn('blend-mode-unsupported', `Blend mode ${mode} has no CSS equivalent`);
    return '';
  }
  return `mix-blend-mode:${mode};`;
}

export function effectsCss(node: BaseNode, warn: Warn): string {
  const shadows: string[] = [],
    filters: string[] = [],
    backdrops: string[] = [];
  for (const effect of node.components.effects?.effects ?? []) {
    if (!effect.visible) continue;
    if (isProgramEffect(effect)) {
      warn('program-unsupported', 'Program effect is omitted');
      continue;
    }
    if (
      (effect.type === 'innerShadow' || effect.type === 'dropShadow') &&
      effect.blendMode &&
      effect.blendMode !== 'normal'
    )
      warn(
        'effect-blend-unsupported',
        'Shadow blend mode is approximated as normal',
      );
    if (
      effect.type === 'innerShadow' &&
      !['rect', 'frame', 'section', 'image'].includes(node.type)
    )
      warn(
        'shadow-approximated',
        'Inner shadow follows the HTML box rather than the vector silhouette',
      );
    switch (effect.type) {
      case 'blur':
        filters.push(`blur(${number(Math.max(0, effect.radius) / 2)}px)`);
        break;
      case 'backgroundBlur':
        backdrops.push(`blur(${number(Math.max(0, effect.radius) / 2)}px)`);
        break;
      case 'dropShadow':
      case 'innerShadow': {
        if (effect.type === 'innerShadow') break;
        shadows.push(
          `${number(effect.offset?.x ?? 0)}px ${number(effect.offset?.y ?? 0)}px ${number(effect.radius)}px ${number(effect.spread ?? 0)}px ${colorCss(effect.color ?? { r: 0, g: 0, b: 0, a: 0.25 })}`,
        );
        if (
          node.type !== 'rect' &&
          node.type !== 'frame' &&
          node.type !== 'section'
        )
          warn(
            'shadow-approximated',
            'Shadow follows the HTML box rather than the vector silhouette',
          );
        break;
      }
    }
  }
  return `${shadows.length ? `box-shadow:${shadows.join(',')};` : ''}${filters.length ? `filter:${filters.join(' ')};` : ''}${backdrops.length ? `backdrop-filter:${backdrops.join(' ')};` : ''}`;
}

/** Shared CSS image Fill sizing and fidelity used by boxes and inline glyphs. */
export function imageFillCss(
  paint: ImagePaint,
  warn: Warn,
): { size: string; repeat: string } {
  if (!imageAdjustmentsAreNeutral(paint.adjustments))
    warn('image-adjustments-unsupported', 'Image tone adjustments are omitted');
  if (paint.tileScale !== undefined && paint.tileScale !== 1)
    warn('image-tile-approximated', 'Image tile scale is omitted');
  return {
    size:
      paint.scaleMode === 'fit'
        ? 'contain'
        : paint.scaleMode === 'tile'
          ? 'auto'
          : 'cover',
    repeat: paint.scaleMode === 'tile' ? 'repeat' : 'no-repeat',
  };
}

/** Match render-core's normalized source rectangle, including its bounds clamp. */
function cropImageMarkup(
  src: string,
  name: string,
  crop: ImageCropTransform | undefined,
  style: string,
  warn: Warn,
): string | undefined {
  const [a, b, tx, c, d, ty] = crop ?? [1, 0, 0, 0, 1, 0];
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  const xs = [tx, a + tx, b + tx, a + b + tx];
  const ys = [ty, c + ty, d + ty, c + d + ty];
  const left = clamp(Math.min(...xs)),
    top = clamp(Math.min(...ys)),
    width = clamp(Math.max(...xs)) - left,
    height = clamp(Math.max(...ys)) - top;
  if (!(width > 0 && height > 0)) {
    // Native's degenerate fallback selects one source pixel. Its intrinsic
    // dimensions are unavailable to this pure serializer, so keep the visual
    // fallback explicit instead of inventing a source-pixel size.
    warn(
      'image-crop-approximated',
      'Degenerate image crop is approximated as cover',
    );
    return undefined;
  }
  return `<div class="crystal-paint" style="overflow:hidden;${escapeHtml(style)}"><img alt="${escapeHtml(name)}" src="${escapeHtml(src)}" style="position:absolute;max-width:none;max-height:none;object-fit:fill;width:${number(100 / width)}%;height:${number(100 / height)}%;left:${number((-100 * left) / width)}%;top:${number((-100 * top) / height)}%"></div>`;
}

export function emitHtmlPaint(
  graph: SceneGraphLike,
  node: BaseNode,
  nextId: (prefix: string) => string,
  image: (source: string) => string | null,
  warn: Warn,
  programFill: (fillIndex: number) => string | null = () => null,
): string {
  const parts: string[] = [];
  const radius = cornerCss(node);
  const rectangular = ['rect', 'frame', 'section', 'group', 'image'].includes(
    node.type,
  );
  const vector = (fills: Fill[], strokes = false): void => {
    const projected: BaseNode = {
      ...node,
      components: {
        ...node.components,
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        effects: undefined,
        children: undefined,
        text: undefined,
        image: undefined,
        fills: { fills },
        strokes: strokes ? node.components.strokes : undefined,
      },
    };
    // The SVG owner serializes every vector shape. This read-only projection
    // isolates the node's own paint without constructing or mutating a scene.
    const leaf = new Proxy(graph, {
      get(target, key) {
        if (key === 'getNode')
          return (id: string) => (id === node.id ? projected : undefined);
        if (key === 'getChildIds') return () => [];
        const value: unknown = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const result = serializeNodeToSvg(leaf, node.id, {
      idPrefix: nextId('html-paint-'),
    });
    if (!result.ok) throw new Error('Canonical SVG paint export failed');
    for (const outcome of result.report.outcomes)
      if (outcome.kind !== 'vector')
        warn(outcome.reason.code, outcome.reason.detail ?? outcome.reason.code);
    parts.push(
      result.svg.replace(
        '<svg ',
        '<svg class="crystal-paint" aria-hidden="true" style="overflow:visible" ',
      ),
    );
  };
  if (node.components.image) {
    const img = node.components.image;
    const src = image(img.src);
    if (src) {
      if (!imageAdjustmentsAreNeutral(img.adjustments))
        warn(
          'image-adjustments-unsupported',
          'Image tone adjustments are omitted',
        );
      const cropped =
        img.fit === 'crop'
          ? cropImageMarkup(
              src,
              node.name,
              img.cropTransform,
              `border-radius:${radius};`,
              warn,
            )
          : undefined;
      if (cropped) parts.push(cropped);
      else if (img.fit === 'tile') {
        if (img.tileScale !== undefined && img.tileScale !== 1)
          warn('image-tile-approximated', 'Image tile scale is omitted');
        parts.push(
          `<div class="crystal-paint" style="border-radius:${radius};background-image:url(${escapeHtml(cssString(src))});background-repeat:repeat"></div>`,
        );
      } else {
        parts.push(
          `<img class="crystal-paint" alt="${escapeHtml(node.name)}" src="${escapeHtml(src)}" style="border-radius:${radius};object-fit:${img.fit === 'crop' ? 'cover' : img.fit}">`,
        );
      }
    }
  }
  // Text Fill stacks paint glyphs through emitHtmlText, never a background box.
  const boxFills = node.components.text
    ? []
    : (node.components.fills?.fills ?? []);
  // The topmost solid box fill reads `--crystal-fill` first, so behavior CSS
  // can recolour the node (`&:hover{--crystal-fill:#222}`); the authored
  // colour is the fallback, and every `.crystal-node` resets the variable so
  // it never reaches a descendant's paint.
  let overridableFill = -1;
  if (rectangular)
    boxFills.forEach((fill, index) => {
      if (fill.visible && fill.paint.type === 'solid') overridableFill = index;
    });
  for (const [index, fill] of boxFills.entries()) {
    if (!fill.visible) continue;
    if (isProgramPaint(fill.paint)) {
      // The host's still of the program (its first frame), stretched over the
      // box it was drawn for.
      const src = programFill(index);
      if (!src) {
        warn('program-unsupported', 'Program fill is omitted');
        continue;
      }
      if (!rectangular)
        warn(
          'program-shape-approximated',
          'Program fill is clipped to the HTML box',
        );
      parts.push(
        `<div class="crystal-paint" style="border-radius:${radius};opacity:${number(fill.opacity)};${blendCss(fill.blendMode, warn)}background-image:url(${escapeHtml(cssString(src))});background-size:100% 100%;background-repeat:no-repeat;"></div>`,
      );
      continue;
    }
    if (fill.paint.type === 'image') {
      const src = image(fill.paint.imageHash);
      if (!src) continue;
      const paint = fill.paint;
      const { size: fit, repeat } = imageFillCss(paint, warn);
      if (!rectangular)
        warn(
          'image-shape-approximated',
          'Image fill is clipped to the HTML box',
        );
      const style = `border-radius:${radius};opacity:${number(fill.opacity)};${blendCss(fill.blendMode, warn)}`;
      const cropped =
        paint.scaleMode === 'crop'
          ? cropImageMarkup(src, node.name, paint.cropTransform, style, warn)
          : undefined;
      parts.push(
        cropped ??
          `<div class="crystal-paint" style="${style}background-image:url(${escapeHtml(cssString(src))});background-position:center;background-size:${fit};background-repeat:${repeat};"></div>`,
      );
    } else if (fill.paint.type === 'solid' && rectangular) {
      const color = colorCss(fill.paint.color, fill.opacity);
      parts.push(
        `<div class="crystal-paint" style="border-radius:${radius};background:${index === overridableFill ? `var(${FILL_COLOR_VARIABLE},${color})` : color};${blendCss(fill.blendMode, warn)}"></div>`,
      );
    } else {
      if ('transform' in fill.paint && fill.paint.transform)
        warn(
          'gradient-transform-approximated',
          'Gradient affine transform is omitted',
        );
      vector([fill]);
    }
  }
  if (node.components.strokes?.strokes.some((stroke) => stroke.visible)) {
    if (node.components.text)
      warn('text-stroke-unsupported', 'Text outline is omitted');
    else vector([], true);
  }
  if (node.components.cornerSmoothing?.cornerSmoothing)
    warn(
      'squircle-approximated',
      'Corner smoothing is approximated by a rounded corner',
    );
  return parts.join('');
}

/** Inset shadows composite over the filled body and descendants, like the canvas. */
export function innerShadowMarkup(node: BaseNode): string {
  const shadows = (node.components.effects?.effects ?? [])
    .filter(
      (effect): effect is BuiltinEffect =>
        !isProgramEffect(effect) &&
        effect.visible &&
        effect.type === 'innerShadow',
    )
    .map(
      (effect) =>
        `inset ${number(effect.offset?.x ?? 0)}px ${number(effect.offset?.y ?? 0)}px ${number(effect.radius)}px ${number(effect.spread ?? 0)}px ${colorCss(effect.color ?? { r: 0, g: 0, b: 0, a: 0.25 })}`,
    );
  return shadows.length
    ? `<div class="crystal-paint" style="border-radius:${cornerCss(node)};box-shadow:${shadows.join(',')}"></div>`
    : '';
}
