/**
 * Pure helpers for `TextShape.buildSprites` — extracted so the orchestrating
 * class doesn't grow these inline. No PixiJS / engine context dependencies;
 * trivially unit-testable in isolation.
 */
import { cssToRgba } from '@repo/paint';

/**
 * Effective-screen-size atlas bucket.
 *
 * Text in this engine paints under the Figma model: glyphs scale visually
 * with the canvas zoom (a 16px font at zoom 2× appears 32 screen px tall)
 * AND stay crisp at any zoom. To keep them crisp the rasterizer must produce
 * a tile whose pixel count matches the on-screen pixel count. Otherwise
 * upscaling a 16-px atlas tile to 32 screen px bilinear-samples and blurs.
 *
 * Naïvely keying tiles on `fontSize × viewportScale` would re-rasterize
 * every glyph every smooth-zoom frame. Snapping to an exponential bucket
 * ladder fixes this — re-rasterize only when the effective size crosses a
 * ladder rung. Within a bucket, the cached tile stays valid as the user
 * pinch-zooms.
 *
 * Ladder: `LADDER_STEP^n` rounded to whole pixels. With `LADDER_STEP = 1.25`,
 * the rungs near common UI sizes are `…12, 15, 18, 23, 28, 36, 44, 55, 69,
 * 86, 107, 134, 168, 210, 262, 327, 409, 512`. Worst-case ratio between
 * effective size and snapped bucket is `sqrt(1.25) ≈ 1.118` plus small
 * whole-pixel rounding error — under 14% off, well below the threshold
 * where bilinear sampling becomes visibly blurry to the eye.
 *
 * `MAX_BUCKET_PX` caps the largest rasterized tile so extreme zooms on
 * extreme heading sizes don't blow through the 2048×2048 atlas pages in a
 * few characters. Above the cap we accept some bilinear upscaling — the
 * alternative is rasterizing 1000+ px glyph tiles that fragment the atlas.
 */
const LADDER_STEP = 1.25;
const LADDER_LOG = Math.log(LADDER_STEP);
const MAX_BUCKET_PX = 512;
/**
 * Minimum rasterization size. Below ~8 px the CPU rasterizer has too few
 * pixels per glyph to produce clean anti-aliased outlines — stems thin out
 * and AA looks washed-out at extreme zoom-out. We always rasterize at
 * ≥ MIN_BUCKET_PX and let bilinear downsampling cover the gap when the
 * effective screen size falls below it. The downsample is ≤ 2× in the
 * common case (effective near 4 px → 8-px tile downsampled to 4 px), well
 * within bilinear's clean range — slight softening, no aliasing.
 */
const MIN_BUCKET_PX = 8;

export function sizeBucketFor(fontSizePx: number, viewportScale = 1): number {
  const effective = Math.max(1, fontSizePx * viewportScale);
  if (effective >= MAX_BUCKET_PX) return MAX_BUCKET_PX;
  // Round to the nearest ladder rung in LOG space (= geometric-mean snapping
  // in linear space). Then round the rung's value to whole pixels because
  // the rasterizer measures in integer pixels.
  const exp = Math.round(Math.log(effective) / LADDER_LOG);
  return Math.max(MIN_BUCKET_PX, Math.round(Math.pow(LADDER_STEP, exp)));
}

/**
 * Snap a raw viewport scale to the same exponential ladder used for
 * glyph-size buckets. The result is a stable identifier for "what bucket
 * tier of zoom we're in" — used by TextShape to detect when the user has
 * crossed a ladder threshold and the atlas tiles need re-rasterization.
 *
 * Returns the snapped scale factor itself (not an integer index) so the
 * comparison in `syncText` is direct: `current === previous` means the
 * effective bucket for every glyph is unchanged → no recompute needed.
 */
export function viewportScaleBucketFor(viewportScale: number): number {
  if (viewportScale <= 0) return 0;
  return Math.pow(LADDER_STEP, Math.round(Math.log(viewportScale) / LADDER_LOG));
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
