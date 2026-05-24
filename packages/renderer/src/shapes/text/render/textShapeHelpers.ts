/**
 * Pure helpers for the text rendering pipeline. No PixiJS / engine context
 * dependencies; trivially unit-testable in isolation.
 */
import { cssToRgba } from '@repo/paint';

/**
 * Parse a CSS color string into PixiJS sprite tint (24-bit RGB) plus alpha
 * (0..1). BitmapText tint is RGB-only — it gets multiplied against the
 * rendered glyph's RGB channels — and alpha rides on `sprite.alpha`. Without
 * this split, `rgba(..., 0.5)` text would render fully opaque because the
 * 24-bit tint has no room for the alpha channel.
 *
 * Falls back to opaque black for unparseable inputs (e.g. an inherited
 * `'currentColor'` keyword that never got resolved into a real value).
 */
export function parseColorToTint(css: string): { tint: number; alpha: number } {
  const rgba = cssToRgba(css);
  if (!rgba) return { tint: 0x000000, alpha: 1 };
  return {
    tint:
      ((Math.round(rgba.r * 255) & 0xff) << 16) |
      ((Math.round(rgba.g * 255) & 0xff) << 8) |
      (Math.round(rgba.b * 255) & 0xff),
    alpha: rgba.a,
  };
}
