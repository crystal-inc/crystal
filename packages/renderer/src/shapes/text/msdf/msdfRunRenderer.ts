import * as PIXI from 'pixi.js';
import { parseColorToTint } from '../render/textShapeHelpers';
import type { LayoutRun } from '../types';
import { getMsdfFontFamily } from './msdfFontRegistry';

// [sdf-debug] Probe #18 — inspect what chars the BitmapFont can render at
// the moment a BitmapText is constructed. If a char that the run contains
// is missing from `font.chars`, the painted glyph will be blank — the
// classic "I typed a new char and it doesn't show up" symptom. Compare
// the `missing` array against the run's text to spot atlas-vs-recompute
// timing races. No-ops when PIXI.Cache isn't available (some unit tests
// stub PixiJS down to just BitmapText).
function logFontCoverageMismatch(bitmapFontFamily: string, text: string): void {
  if (!PIXI.Cache?.has) return;
  const cacheKey = `${bitmapFontFamily}-bitmap`;
  const font = PIXI.Cache.has(cacheKey) ? PIXI.Cache.get(cacheKey) : null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chars = font ? ((font as any).chars as Record<string, unknown> | undefined) : undefined;
  if (!chars) {
    console.log('[sdf-debug] buildBitmapTextForRun.no-font-chars', { bitmapFontFamily, text });
    return;
  }
  const missing: string[] = [];
  for (const ch of text) {
    if (!(ch in chars)) missing.push(ch);
  }
  if (missing.length > 0) {
    console.log('[sdf-debug] buildBitmapTextForRun.missing-chars', {
      bitmapFontFamily,
      text,
      missing,
      existingCharCount: Object.keys(chars).length,
    });
  }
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
 * Build a PixiJS BitmapText for a single LayoutRun. Returns null if no MSDF
 * font is registered for (run.fontFamily, run.fontWeight, italic) — the caller
 * (TextShape.buildSprites) skips the run in that case.
 *
 * BitmapText handles all SDF shader plumbing internally — uniform binding,
 * batching, world transform — through PixiJS's native AbstractBitmapTextPipe
 * (which routes through SdfShader when the font's distanceField.type !== 'none').
 */
export function buildBitmapTextForRun(
  run: LayoutRun,
  placement: RunPlacement,
  opts: BuildBitmapTextOptions = {},
): PIXI.BitmapText | null {
  const resolvedFamily = opts.fontOverride?.family ?? run.fontFamily;
  const resolvedWeight = opts.fontOverride?.weight ?? run.fontWeight;
  const resolvedItalic =
    opts.fontOverride?.italic ?? (run.fontStyle === 'italic');
  const bitmapFontFamily = getMsdfFontFamily(resolvedFamily, resolvedWeight, resolvedItalic);
  if (!bitmapFontFamily) return null;

  // Node-level fill (when present) fully replaces the per-run mark color —
  // alpha included. Node-fill-wins-over-mark-color is the convention: a fill
  // set on the text node takes precedence over any per-run mark color. With
  // no override, fall back to the mark's CSS color parse.
  const { tint, alpha } = opts.tintOverride
    ? opts.tintOverride
    : parseColorToTint(run.color);

  logFontCoverageMismatch(bitmapFontFamily, run.text);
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
  return bt;
}
