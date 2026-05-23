/**
 * Pure helpers for `TextShape.buildSprites` — extracted so the orchestrating
 * class doesn't grow these inline. No PixiJS / engine context dependencies;
 * trivially unit-testable in isolation.
 */
import { cssToRgba } from '@repo/paint';

/**
 * Atlas size bucket.
 *
 * Text in this engine paints at LOGICAL pixel size on screen — independent
 * of the canvas viewport zoom. The text container counter-scales by
 * `1/viewportScale` so a glyph rasterized at `fontSize` pixels lands on
 * screen at exactly `fontSize` pixels regardless of zoom level. Sampling
 * is always 1:1 between atlas tile and screen pixels, so glyphs stay
 * crisp at any zoom without ever re-rasterizing.
 *
 * `sizeBucketFor` therefore only needs to round neighboring sizes
 * together — `16` and `16.5` share a tile to keep the atlas compact.
 * Step is 1px, sufficient at typical UI sizes.
 */
export function sizeBucketFor(fontSizePx: number): number {
  return Math.max(1, Math.round(fontSizePx));
}

/**
 * Serialize a variable-font axes map into a deterministic atlas-key fragment.
 * Entries are sorted by axis name so `{ wght: 700, slnt: -10 }` and
 * `{ slnt: -10, wght: 700 }` produce the same key, and the result joins to a
 * compact `axis=value|axis=value` string — short enough to keep atlas keys
 * cheap, deterministic enough to use as a cache key alongside `glyphId` and
 * `fontHash`.
 */
export function encodeAxes(axes: Record<string, number>): string {
  const entries = Object.entries(axes).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return entries.map(([k, v]) => `${k}=${v}`).join('|');
}

/**
 * Parse a CSS color string into PixiJS sprite tint (24-bit RGB) plus alpha
 * (0..1). Sprite tint is RGB-only — it gets multiplied against the texture's
 * RGB channels — and alpha rides on `sprite.alpha`. Without this split,
 * `rgba(..., 0.5)` text would render fully opaque because the 24-bit tint
 * has no room for the alpha channel.
 *
 * Atlas tiles carry the glyph alpha replicated into RGB (R8 source expanded
 * at upload time). The final on-screen color is
 *   `(tint.rgb / 255) × alphaMask × sprite.alpha`
 * — exactly what a tinted, partially-transparent glyph should look like.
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
