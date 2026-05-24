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
// Exponential-ladder snap shared by atlas bucketing + viewport-scale bucketing.
// `LADDER_STEP = 1.25` keeps each bucket within sqrt(1.25) ≈ 11.8% of the
// effective screen size — under the threshold where bilinear sampling
// becomes visibly blurry. A coarser step would orphan more tiles per zoom
// change; a finer step would re-rasterize more often.
const LADDER_STEP = 1.25;
const LADDER_LOG = Math.log(LADDER_STEP);
// Cap raised from 512 → 1024 so glyphs stay crisp at much higher zoom.
//   - 16px font at 50× zoom: effective 800 → bucket 821 (clamped to 1024
//     ceiling — actually returns the ladder rung 819, no clamp needed) →
//     near-1:1 sampling instead of 1.56× upscale = visibly sharp.
//   - 40px font at 25× zoom: effective 1000 → bucket near 1024 → sharp.
//   - Above the cap (extreme heading × extreme zoom) we still upsample,
//     but the threshold is doubled vs the previous 512 limit.
//
// Memory cost: ONE 1024-px RGBA tile is 1024² × 4 = 4 MB. A 2048×2048
// atlas page fits 4 such tiles. With ATLAS_MAX_PAGES = 8, theoretical
// upper bound is ~128 MB of GPU memory dedicated to extreme-zoom glyphs.
// LRU eviction reclaims unused tiles after 600 frames so this only
// stresses memory when many huge glyphs are on-screen simultaneously —
// extremely unusual workload.
//
// A higher cap (e.g. 2048) would give one tile per entire atlas page,
// blocking other glyphs at that zoom level. Architectural alternative for
// truly unlimited zoom sharpness is SDF rasterization (Figma's WebGPU
// approach) — out of scope here; the 1024 cap covers the realistic UX
// range without a renderer rewrite.
const MAX_BUCKET_PX = 1024;
// Below ~8 px the CPU rasterizer has too few pixels per glyph for clean AA
// — stems thin out and the result looks washed-out at extreme zoom-out.
// Clamping at 8 keeps tile quality up; bilinear downsampling covers the
// gap when effective screen size falls below it.
const MIN_BUCKET_PX = 8;

function snapToLadder(value: number): number {
  return Math.pow(LADDER_STEP, Math.round(Math.log(value) / LADDER_LOG));
}

export function sizeBucketFor(fontSizePx: number, viewportScale = 1): number {
  const effective = Math.max(1, fontSizePx * viewportScale);
  if (effective >= MAX_BUCKET_PX) return MAX_BUCKET_PX;
  // Snap to ladder, round to whole pixels (rasterizer takes integers), then
  // clamp on BOTH ends — the snap can land slightly above 512 near the cap
  // (e.g. 1.25^28 = 652 rounds to 652) and would otherwise silently exceed
  // the documented atlas pressure budget.
  const snapped = Math.round(snapToLadder(effective));
  return Math.min(MAX_BUCKET_PX, Math.max(MIN_BUCKET_PX, snapped));
}

/**
 * Snap a raw viewport scale to the same exponential ladder used for
 * glyph-size buckets. Used by TextShape to detect when the user has crossed
 * a ladder threshold and atlas tiles need re-rasterization. Smooth pinch-
 * zoom inside one bucket stays unchanged → no recompute, cache stays warm.
 *
 * Returns 0 only for non-positive input (defensive — the engine shouldn't
 * ever feed us a zero scale, but resize-during-init can transiently).
 */
export function viewportScaleBucketFor(viewportScale: number): number {
  if (viewportScale <= 0) return 0;
  return snapToLadder(viewportScale);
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
