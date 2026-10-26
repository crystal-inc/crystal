import type { Fill } from '@repo/paint';
import { fillToAttrs } from '../svg-export/emitPaint';
import type { SerializeContext } from '../svg-export/context';
import { escapeXmlAttr } from '../svg-export/escapeXml';
import { colorCss, cssString, number, TEXT_COLOR_VARIABLE } from './format';
import { blendCss, imageFillCss, type Warn } from './emitPaint';

export interface TextPaintContext {
  nextId(prefix: string): string;
  image(source: string): string | null;
  imageSize?(
    source: string,
  ): { readonly width: number; readonly height: number } | null;
  warn: Warn;
  width: number;
  height: number;
}

type Background = {
  image: string;
  size: string;
  repeat: string;
  blend: string;
};
const svgImage = (svg: string) =>
  `url(${cssString(`data:image/svg+xml,${encodeURIComponent(svg)}`)})`;

/** One inline glyph mask, with ordinary CSS background layers in paint order. */
export function textFillsCss(
  fills: readonly Fill[],
  context: TextPaintContext,
): string {
  const visible = fills.filter((fill) => fill.visible);
  const only = visible.length === 1 ? visible[0]! : null;
  if (only?.paint.type === 'solid')
    return `color:var(${TEXT_COLOR_VARIABLE},${colorCss(only.paint.color, only.opacity)});${blendCss(only.blendMode, context.warn)}`;
  if (visible.length === 0) return 'color:transparent';
  const width = Math.max(1e-6, context.width),
    height = Math.max(1e-6, context.height);
  const backgrounds: Background[] = [];
  for (const fill of visible) {
    const blend =
      blendCss(fill.blendMode, context.warn)
        .replace('mix-blend-mode:', '')
        .replace(';', '') || 'normal';
    if (fill.paint.type === 'solid') {
      const color = colorCss(fill.paint.color, fill.opacity);
      backgrounds.push({
        image: `linear-gradient(${color},${color})`,
        size: '100% 100%',
        repeat: 'no-repeat',
        blend,
      });
      continue;
    }
    if (fill.paint.type === 'image' && fill.paint.scaleMode === 'tile') {
      const paint = fill.paint;
      const source = context.image(paint.imageHash);
      if (!source) continue;
      const { size: backgroundSize, repeat } = imageFillCss(
        paint,
        context.warn,
      );
      let image = `url(${cssString(source)})`;
      if (fill.opacity !== 1) {
        const size = context.imageSize?.(paint.imageHash);
        if (!size) {
          context.warn(
            'image-size-unavailable',
            'Image dimensions are needed to compose translucent image tiles',
          );
          continue;
        }
        image = svgImage(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${number(size.width)}" height="${number(size.height)}"><image href="${escapeXmlAttr(source)}" width="${number(size.width)}" height="${number(size.height)}" opacity="${number(fill.opacity)}"/></svg>`,
        );
      }
      backgrounds.push({ image, size: backgroundSize, repeat, blend });
      continue;
    }
    const ctx: SerializeContext = {
      defs: [],
      precision: 6,
      paintBounds: { width, height },
      nextId: context.nextId,
      image: context.image,
      addDegradation: (code, detail) => context.warn(code, detail ?? code),
    };
    if ('transform' in fill.paint && fill.paint.transform)
      context.warn(
        'gradient-transform-approximated',
        'Gradient affine transform is omitted',
      );
    const attrs = fillToAttrs({ ...fill, blendMode: 'normal' }, ctx);
    if (attrs === null) continue;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${number(width)} ${number(height)}" preserveAspectRatio="none"><defs>${ctx.defs.join('')}</defs><rect width="${number(width)}" height="${number(height)}" ${attrs}/></svg>`;
    backgrounds.push({
      image: svgImage(svg),
      size: '100% 100%',
      repeat: 'no-repeat',
      blend,
    });
  }
  if (!backgrounds.length) return 'color:transparent';
  // CSS backgrounds are top-first; authored Fill collections are bottom-first.
  backgrounds.reverse();
  return `color:transparent;background-image:${backgrounds.map((layer) => layer.image).join(',')};background-size:${backgrounds.map((layer) => layer.size).join(',')};background-repeat:${backgrounds.map((layer) => layer.repeat).join(',')};background-position:center;background-blend-mode:${backgrounds.map((layer) => layer.blend).join(',')};background-clip:text;-webkit-background-clip:text`;
}
