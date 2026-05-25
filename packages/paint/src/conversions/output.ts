import { parse, rgb } from 'culori';
import type { RGBA } from '../types/rgba';

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const round255 = (v: number) => Math.round(clamp01(v) * 255);

export function rgbaToPixi(rgba: RGBA): number {
  return (round255(rgba.r) << 16) | (round255(rgba.g) << 8) | round255(rgba.b);
}

export function rgbaToCss(rgba: RGBA): string {
  return `rgba(${round255(rgba.r)}, ${round255(rgba.g)}, ${round255(rgba.b)}, ${rgba.a})`;
}

/** Parses any CSS color string (hex, rgb/rgba, hsl/hsla, named, etc.) to a PixiJS 0xRRGGBB integer. */
export function cssToPixi(raw: string): number {
  const parsed = rgb(parse(raw));
  if (!parsed) return 0x000000;
  return (round255(parsed.r ?? 0) << 16) | (round255(parsed.g ?? 0) << 8) | round255(parsed.b ?? 0);
}

/**
 * Inverse of `rgbaToPixi`: a 24-bit PixiJS tint (0xRRGGBB) plus a scalar
 * alpha back to the canonical `RGBA`. Each channel comes out in [0, 1].
 *
 * Used by the renderer when bridging PixiJS-shaped inputs (BitmapText
 * `tint` + `alpha`) into shader uniforms that expect normalised colors.
 */
export function pixiTintToRgba(tint: number, alpha: number): RGBA {
  return {
    r: ((tint >> 16) & 0xff) / 255,
    g: ((tint >> 8) & 0xff) / 255,
    b: (tint & 0xff) / 255,
    a: clamp01(alpha),
  };
}

/**
 * Premultiplied-alpha form of an `RGBA`: each color channel scaled by the
 * alpha. PixiJS's framebuffer blender expects source colors in this form,
 * so anything we push into a shader's `vec4` color uniform that gets
 * blended with the framebuffer must be premultiplied.
 *
 * Pure — does not mutate the input.
 */
export function premultiplyRgba(rgba: RGBA): RGBA {
  return {
    r: rgba.r * rgba.a,
    g: rgba.g * rgba.a,
    b: rgba.b * rgba.a,
    a: rgba.a,
  };
}
