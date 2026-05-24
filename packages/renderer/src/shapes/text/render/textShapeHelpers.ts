/**
 * Pure helpers for `TextShape.buildSprites` — extracted so the orchestrating
 * class doesn't grow these inline. No PixiJS / engine context dependencies;
 * trivially unit-testable in isolation.
 */
import { cssToRgba } from '@repo/paint';

/**
 * Effective-screen-size atlas bucket.
 *
 * Text in this engine scales visually with the canvas like every primitive:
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
// Cap progression: 512 → 1024 → 1700. The 1700 value is the largest
// where Inter's tallest glyphs (descender + ascender extents, accents
// like Polish Ą / Ǵ) stay within the 2048×2048 atlas page after the
// rasterizer's 2-px padding. Empirically: 1700 × 1.2 (font extent
// safety factor) + 2 = ~2042, fits with ~6 px headroom.
//
// A 3000-px cap was tried briefly (paired with 4096² atlas pages) but
// reverted — Skia CPU rasterization at 3000² = 9M pixels per glyph
// runs at ~150-300 ms each, freezing the editor on every bucket-cross
// during smooth zoom. The real path to sharper-at-any-zoom WITHOUT
// rasterization lag is the dynamic SDF atlas described in
// `docs/text-rendering-architecture-decision.md` (tiny constant-size
// tiles, analytic edge AA in shader). Until that ships, 1700 is the
// stable cap that balances sharpness vs per-frame raster cost.
//
// `FALLBACK_BUCKET_PX = 1024` is the safety net for glyphs whose
// bounds DO exceed expectations (rare: calligraphic / display fonts,
// some symbol glyphs, future fonts we haven't seen). When `atlas.alloc`
// returns null at the primary bucket, textShape retries at the
// fallback bucket which is guaranteed to fit since 1024 was the prior
// stable cap. A single tall glyph then renders slightly softer than
// its run-mates, never disappears.
//
// At MAX_BUCKET_PX = 1700 (with DPR factored into the effective size):
//   - 16px font on Retina (DPR 2) at 27× CSS zoom: effective 864 →
//     bucket near 1024 → 1:1 device sampling. Crisp.
//   - 16px font on Retina at 53× CSS zoom: effective 1700 → bucket
//     1700 → 1:1. Crisp curves at this inspection-zoom level.
//   - 16px font on Retina at 100× CSS zoom: effective 3200 → clamped
//     to 1700 → 1.88× upsample. Some softening; SDF rewrite is the
//     real fix above this zoom range.
//
// Memory cost: ONE 1700-px R8 tile is 1700² × 1 byte = 2.9 MB; after
// the RGBA expansion the GPU side is 11.6 MB per huge tile. A 2048²
// atlas page fits exactly ONE such tile (with ~17 % page wasted by
// shelf-pack alignment). With ATLAS_MAX_PAGES = 8 the theoretical
// upper bound is ~93 MB of GPU memory dedicated to huge tiles —
// realistic load: 1-3 huge glyphs visible at extreme zoom = 1-3 pages
// monopolised, leaving 5-7 for normal-text glyphs. LRU eviction
// reclaims unused tiles after 600 frames so the budget is restored as
// the user zooms back out.
/**
 * **DEPRECATED post-Stage C cutover.** Only used by the bitmap first-paint
 * stand-in path; SDF rendering does NOT consult this. Scheduled for removal
 * once bitmap pipeline cleanup ships.
 */
const MAX_BUCKET_PX = 1700;
// Last-resort bucket for the per-glyph fallback path in textShape —
// see the `FALLBACK_BUCKET_PX` comment above. Exposed so the caller
// can stay in sync with the safety value.
/**
 * **DEPRECATED post-Stage C cutover.** Only used by the bitmap first-paint
 * stand-in path; SDF rendering does NOT consult this. Scheduled for removal
 * once bitmap pipeline cleanup ships.
 */
export const FALLBACK_BUCKET_PX = 1024;
// Below ~8 px the CPU rasterizer has too few pixels per glyph for clean AA
// — stems thin out and the result looks washed-out at extreme zoom-out.
// Clamping at 8 keeps tile quality up; bilinear downsampling covers the
// gap when effective screen size falls below it.
/**
 * **DEPRECATED post-Stage C cutover.** Only used by the bitmap first-paint
 * stand-in path; SDF rendering does NOT consult this. Scheduled for removal
 * once bitmap pipeline cleanup ships.
 */
const MIN_BUCKET_PX = 8;
// Below this effective screen-pixel size, snap each bucket to the nearest
// INTEGER instead of the exponential ladder. Why: the 1.25 ladder's
// worst-case ~12% bilinear upsample lands exactly in the perceptually
// worst band (8-15 effective px) — small text stems where the eye is
// most sensitive to softening. Integer snap caps the worst-case at ~6%
// in this band (0.5 px max snap distance / smallest bucket 8).
//
// Memory cost is bounded: 8 extra integer rungs (8,9,10,11,12,13,14,15)
// vs the 4 native ladder rungs (8,9,12,15). Tiles at these sizes are
// tiny (~10×12 px = 120 bytes per glyph per rung); for a typical session
// touching ~200 unique glyphs the extra atlas footprint is ~100 KB —
// well below the existing per-page LRU eviction budget.
//
// Threshold value: 16 is the natural break — at and above, the ladder's
// next rungs (15, 18, 23) are dense enough that the worst-case ratio
// stays under the documented 14% blur limit without integer snap. Below
// 16 the gap (9→12, 12→15) is wide enough that EVERY in-between value
// pays the full bilinear penalty.
/**
 * **DEPRECATED post-Stage C cutover.** Only used by the bitmap first-paint
 * stand-in path; SDF rendering does NOT consult this. Scheduled for removal
 * once bitmap pipeline cleanup ships.
 */
const INTEGER_SNAP_BELOW_PX = 16;

function snapToLadder(value: number): number {
  return Math.pow(LADDER_STEP, Math.round(Math.log(value) / LADDER_LOG));
}

export function sizeBucketFor(fontSizePx: number, viewportScale = 1): number {
  const effective = Math.max(1, fontSizePx * viewportScale);
  if (effective >= MAX_BUCKET_PX) return MAX_BUCKET_PX;
  // Small-size band: snap to nearest integer so 8-15 effective land on
  // distinct buckets. See INTEGER_SNAP_BELOW_PX comment for the rationale.
  if (effective < INTEGER_SNAP_BELOW_PX) {
    return Math.max(MIN_BUCKET_PX, Math.round(effective));
  }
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
