import type { ImageScaling } from '@repo/paint';

/**
 * How an `<image>` is enlarged, as SVG says it (the CSS `image-rendering`
 * property). Smooth is every viewer's default, so it is left unsaid.
 */
export function imageRenderingAttr(scaling: ImageScaling | undefined): string {
  return scaling === 'pixelated' ? ' image-rendering="pixelated"' : '';
}
