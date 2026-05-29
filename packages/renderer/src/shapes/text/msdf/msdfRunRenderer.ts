import * as PIXI from 'pixi.js';
import { parseColorToTint } from '../render/textShapeHelpers';
import type { LayoutRun } from '../types';
import { msdfBitmapCacheKeyFromFamily } from '../keys';
import { getMsdfFontFamily } from './msdfFontRegistry';

// Which characters in `text` the BitmapFont's `chars` dict doesn't have —
// those glyphs paint blank. Returns null when coverage can't be determined
// (Cache unavailable, entry/chars not landed yet) — caller treats null as
// "can't tell, assume covered for now" (a frame-behind race the
// onMsdfRegistered → markDirty path resolves), distinct from an empty array
// ("fully covered"). Shared by `probeFontCoverage` (count + log) and
// `collectRunMissingCodepoints` (codepoints for the readiness check) so the
// paint decision and the readiness decision never disagree.
function missingCharsFor(bitmapFontFamily: string, text: string): string[] | null {
  if (!PIXI.Cache?.has) return null;
  const cacheKey = msdfBitmapCacheKeyFromFamily(bitmapFontFamily);
  if (!PIXI.Cache.has(cacheKey)) return null;
  const font = PIXI.Cache.get(cacheKey);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chars = font ? ((font as any).chars as Record<string, unknown> | undefined) : undefined;
  if (!chars) return null;
  const missing: string[] = [];
  for (const ch of text) {
    if (!(ch in chars)) missing.push(ch);
  }
  return missing;
}

// Per-codepoint coverage probe. Returns the number of characters in `text`
// that the BitmapFont's `chars` dict doesn't have — those glyphs will paint
// blank. Caller (TextShape) latches `hasMissingFontRuns` so the next
// `onUpdate` retries once an append lands.
//
// Also keeps the existing [sdf-debug] log: a non-zero return correlates with
// the typical "typed a new char that hasn't shown up yet" symptom.
//
// When the BitmapFont isn't yet in PixiJS Cache (or Cache isn't available
// — some unit tests stub PixiJS down to just BitmapText), returns 0.
// `hasMsdfFont` already returned true so the slot is registered; if the
// Cache entry hasn't landed yet, that's a different race that the
// onMsdfRegistered → markDirty path handles. Returning text.length here
// would force every cold-start paint into a "missing-runs" retry loop
// even when the bake is just behind by a frame.
function probeFontCoverage(bitmapFontFamily: string, text: string): number {
  const missing = missingCharsFor(bitmapFontFamily, text);
  if (missing === null) return 0;
  if (missing.length > 0) {
    console.log('[sdf-debug] buildBitmapTextForRun.missing-chars', {
      bitmapFontFamily,
      text,
      missing,
    });
  }
  return missing.length;
}

/**
 * Codepoints in `text` the (family, weight, italic) font's MSDF atlas doesn't
 * yet have. Empty means the run can paint every glyph right now; the whole
 * string's codepoints when the slot isn't registered or coverage can't be
 * read yet (treated as "all pending" by the readiness check, which has
 * already gated on `hasMsdfFont`).
 *
 * Exposed for the swap-readiness check (`render/fontReadiness.ts`): the
 * atomic-font-swap hold needs the actual missing codepoints (not just a count)
 * so it can ask whether the font can ever BAKE them — a codepoint no face of
 * the family covers will never land in the atlas, so it must not gate the
 * swap. Reads the SAME `chars` dict `buildBitmapTextForRun` paints from, so
 * the readiness decision and the actual paint never disagree.
 */
export function collectRunMissingCodepoints(
  family: string,
  weight: number,
  italic: boolean,
  text: string,
): number[] {
  const bitmapFontFamily = getMsdfFontFamily(family, weight, italic);
  if (!bitmapFontFamily) return [...text].map((ch) => ch.codePointAt(0) ?? 0);
  const missing = missingCharsFor(bitmapFontFamily, text);
  if (missing === null) return [];
  return missing.map((ch) => ch.codePointAt(0) ?? 0);
}

export interface RunPlacement {
  /** Inline-axis position of the run's leading edge (logical text coordinates). */
  x: number;
  /**
   * Block-axis position of the LINE TOP (not baseline) in logical text
   * coordinates. PixiJS BitmapText interprets `bt.y` as the origin from which
   * its internal cursor starts at `baseLineOffset` (in BMFont units, scaled
   * by `style.fontSize / font.baseMeasurementFontSize`). Each glyph then
   * draws at `bt.y + (baseLineOffset + yOffset) * scale`, which naturally
   * places the line's baseline a bit below `bt.y` according to the font's
   * own metrics. Passing the layout-computed baseline here would double-count
   * the offset and push every glyph down by ~`baseLineOffset * scale` (one
   * em-ish at typical sizes) — i.e. text would appear below the frame.
   */
  y: number;
}

/**
 * Optional overrides for `buildBitmapTextForRun`.
 *
 * `tintOverride` — when supplied, the BitmapText's `tint` + `alpha` are taken
 * from the override instead of being parsed from `run.color`. Used by
 * TextShape to apply node-level `fills` (node fills win over per-run text-mark
 * color).
 *
 * `fontOverride` — when supplied, the BitmapText's `fontFamily` is resolved
 * from this tuple instead of `(run.fontFamily, run.fontWeight, run.fontStyle)`.
 * Used by TextShape's FOUT-mitigation path: when the run's target font isn't
 * yet baked into MSDF, render with the previously-used font so text stays
 * visible during the swap (~100-500 ms worker bake window). All other
 * run properties (fontSize, letterSpacing, color, text) are kept — only the
 * typeface changes.
 */
export interface BuildBitmapTextOptions {
  tintOverride?: { tint: number; alpha: number } | null;
  fontOverride?: { family: string; weight: number; italic: boolean } | null;
}

/**
 * Build a PixiJS BitmapText for a single LayoutRun.
 *
 * Returns `{ bt, missingCharsCount }`:
 *   - `bt` is the constructed BitmapText, or `null` when no MSDF font is
 *     registered for the (family, weight, italic) tuple.
 *   - `missingCharsCount` reports how many characters in the run text the
 *     BitmapFont's `chars` dict doesn't yet have. Non-zero means some glyphs
 *     will paint blank — `TextShape.buildSprites` latches its
 *     `hasMissingFontRuns` flag so the next markDirty-triggered `onUpdate`
 *     re-paints once an append/bake lands.
 *
 * BitmapText handles all SDF shader plumbing internally — uniform binding,
 * batching, world transform — through PixiJS's native AbstractBitmapTextPipe
 * (which routes through SdfShader when the font's distanceField.type !== 'none').
 */
export interface BuildBitmapTextResult {
  bt: PIXI.BitmapText | null;
  missingCharsCount: number;
}

export function buildBitmapTextForRun(
  run: LayoutRun,
  placement: RunPlacement,
  opts: BuildBitmapTextOptions = {},
): BuildBitmapTextResult {
  const resolvedFamily = opts.fontOverride?.family ?? run.fontFamily;
  const resolvedWeight = opts.fontOverride?.weight ?? run.fontWeight;
  const resolvedItalic =
    opts.fontOverride?.italic ?? (run.fontStyle === 'italic');
  const bitmapFontFamily = getMsdfFontFamily(resolvedFamily, resolvedWeight, resolvedItalic);
  if (!bitmapFontFamily) return { bt: null, missingCharsCount: 0 };

  // Node-level fill (when present) fully replaces the per-run mark color —
  // alpha included. Node-fill-wins-over-mark-color is the convention: a fill
  // set on the text node takes precedence over any per-run mark color. With
  // no override, fall back to the mark's CSS color parse.
  const { tint, alpha } = opts.tintOverride
    ? opts.tintOverride
    : parseColorToTint(run.color);

  const missingCharsCount = probeFontCoverage(bitmapFontFamily, run.text);
  const bt = new PIXI.BitmapText({
    text: run.text,
    style: {
      fontFamily: bitmapFontFamily,
      fontSize: run.fontSize,
      letterSpacing: run.letterSpacing,
    },
  });
  bt.x = placement.x;
  bt.y = placement.y;
  bt.tint = tint;
  bt.alpha = alpha;
  return { bt, missingCharsCount };
}
