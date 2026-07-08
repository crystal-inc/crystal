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
 * Parses any CSS color string into a packed `0xRRGGBBAA` straight-alpha integer.
 * The 32-bit sibling of {@link cssToPixi}: it keeps the alpha channel instead of
 * dropping it. This is the render-core chrome-wire color format — the Rust side
 * unpacks R from the top byte and A from the bottom (`0xRRGGBBAA`). Alpha comes
 * from the string (`rgba(…)` / `#RRGGBBAA`), defaulting to opaque; an
 * unparseable string is opaque black.
 */
export function cssToRgba32(raw: string): number {
  const parsed = rgb(parse(raw));
  if (!parsed) return 0x000000ff;
  return (
    ((round255(parsed.r ?? 0) << 24) |
      (round255(parsed.g ?? 0) << 16) |
      (round255(parsed.b ?? 0) << 8) |
      round255(parsed.alpha ?? 1)) >>>
    0
  );
}
