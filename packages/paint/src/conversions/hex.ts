import { formatHex, formatHex8 } from 'culori';
import type { RGBA } from '../types/rgba';
import { parseColorString } from './parse';

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export function rgbaToHex(rgba: RGBA): string {
  return formatHex({
    mode: 'rgb',
    r: clamp01(rgba.r),
    g: clamp01(rgba.g),
    b: clamp01(rgba.b),
  });
}

export function rgbaToHex8(rgba: RGBA): string {
  return formatHex8({
    mode: 'rgb',
    r: clamp01(rgba.r),
    g: clamp01(rgba.g),
    b: clamp01(rgba.b),
    alpha: clamp01(rgba.a),
  });
}

export function hexToRgba(hex: string, a?: number): RGBA {
  const parsed = cssToRgba(hex) ?? { r: 0, g: 0, b: 0, a: 1 };
  return a === undefined ? parsed : { ...parsed, a };
}

/**
 * Parse any CSS color string (hex, rgb/rgba, hsl, named colors, oklch, ...)
 * into RGBA. Returns undefined when the string isn't a recognised color:
 * use this when the caller needs to distinguish "not a color" from "opaque black".
 *
 * A color outside sRGB (a wide-gamut `oklch(...)`, say) has its channels
 * clamped to 0..1 one by one, so every parsed color is a valid RGBA.
 */
export function cssToRgba(css: string): RGBA | undefined {
  const parsed = parseColorString(css);
  if (!parsed) return undefined;
  return {
    r: clamp01(parsed.r ?? 0),
    g: clamp01(parsed.g ?? 0),
    b: clamp01(parsed.b ?? 0),
    a: clamp01(parsed.alpha ?? 1),
  };
}
