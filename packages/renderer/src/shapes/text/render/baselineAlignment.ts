/**
 * Per-font baseline alignment for cross-family fallback within a single line.
 *
 * `PIXI.BitmapText` positions a font's baseline at `bt.y + base * scale` where
 * `base = lineHeight - baseLineOffset`. With Tier-2 fallback a line can mix
 * runs in different fonts, each with its own `baseLineOffset` — passing the
 * shared line-top y to every run would land each font's baseline at a
 * different absolute y. These helpers resolve the line's canonical baseline
 * once (anchored on the first run's font), then shift each run's `bt.y` so
 * ITS own baseline lands on that shared y.
 *
 * Pure math: no TextShape instance state. Reads only the run/line geometry,
 * the MSDF registry, and PixiJS's global BitmapFont Cache.
 */
import * as PIXI from 'pixi.js';
import { getMsdfFontFamily } from '../msdf';
import { msdfBitmapCacheKeyFromFamily } from '../keys';
import type { LayoutRun } from '../types';

/**
 * Compute the line's canonical baseline y in absolute coordinates. Uses
 * the first run's font as the anchor — for single-font lines the result
 * is identical to the pre-fallback behavior of "every BitmapText anchored
 * at lineTopY". For mixed-font lines (cross-family fallback), each run's
 * `computePerFontTopY` shifts bt.y so ITS own baseline lands HERE.
 *
 * Distance from line top to baseline = `base` in BMFont terminology, which
 * PixiJS stores as `font.lineHeight - font.baseLineOffset`. (`baseLineOffset`
 * is `lineHeight - base`, i.e. descent + linegap; NOT the ascent. Using
 * baseLineOffset alone here is wrong — that's the bug that pre-fix made
 * Inter fallback runs sit far below surrounding Lobster glyphs.)
 *
 * Falls back to `lineTopY + blockSize * 0.8` when the first font isn't in
 * PIXI's Cache yet. Matches the layout's own `line.baseline` approximation
 * and keeps cold-start stable.
 */
export function computeLineBaselineY(
  line: { runs: readonly LayoutRun[]; blockSize: number },
  lineTopY: number,
): number {
  const firstRun = line.runs[0];
  if (firstRun) {
    const italic = firstRun.fontStyle === 'italic';
    const familyName = getMsdfFontFamily(firstRun.fontFamily, firstRun.fontWeight, italic);
    const font = familyName ? lookupBitmapFont(familyName) : null;
    if (font) {
      const scale = firstRun.fontSize / font.baseMeasurementFontSize;
      const baseFromTop = font.lineHeight - font.baseLineOffset;
      return lineTopY + baseFromTop * scale;
    }
  }
  return lineTopY + line.blockSize * 0.8;
}

/**
 * Shift the run's `bt.y` so the painted glyphs' baseline lands on the line's
 * shared baseline (`lineBaselineRefY`, computed by `computeLineBaselineY`).
 *
 * CRITICAL — must mirror PixiJS's ACTUAL render math, not the intuitive one.
 * `AbstractBitmapTextPipe._updateContext` draws each glyph at font-unit y
 * `baseLineOffset + char.yOffset + linePositionYShift`, then scales by
 * `fontSize / baseMeasurementFontSize`. A glyph's baseline sits at `base`
 * (= lineHeight − baseLineOffset) below its cell-top, and yOffset is measured
 * from that same cell-top, so the baseline lands `baseLineOffset + base +
 * linePositionYShift = lineHeight + linePositionYShift` (font units) below
 * `bt.y`. Therefore:
 *
 *     bt.y = baseline − (lineHeight + linePositionYShift) · scale
 *
 * The earlier formula used `base` (= lineHeight − baseLineOffset) here, which
 * dropped the `baseLineOffset` term and painted every glyph `baseLineOffset ·
 * scale` too LOW — a FONT-DEPENDENT offset (≈ 3.75px for Inter at 16px). It
 * stayed invisible until strokes (drawn at the true baseline via
 * `computeLineBaselineY`) started rendering on Inter and exposed the gap.
 *
 * `linePositionYShift` replicates PixiJS exactly: `(lineHeight − fontMetrics
 * .fontSize) / 2`, clamped to 0 when it would pull glyphs above baseLineOffset.
 * For our atlases (fontMetrics.fontSize === baseMeasurementFontSize === the
 * bake size) it's 0 for Inter but can be nonzero for other fonts — include it
 * so alignment is pixel-perfect across families.
 *
 * Falls back to `defaultLineTopY` (the shared lineTopY value) when the
 * font hasn't landed in Cache yet.
 */
export function computePerFontTopY(
  run: LayoutRun,
  fontOverride: { family: string; weight: number; italic: boolean } | null,
  lineBaselineRefY: number,
  defaultLineTopY: number,
): number {
  const family = fontOverride?.family ?? run.fontFamily;
  const weight = fontOverride?.weight ?? run.fontWeight;
  const italic = fontOverride?.italic ?? (run.fontStyle === 'italic');
  const familyName = getMsdfFontFamily(family, weight, italic);
  if (!familyName) return defaultLineTopY;
  const font = lookupBitmapFont(familyName);
  if (!font) return defaultLineTopY;
  const scale = run.fontSize / font.baseMeasurementFontSize;
  const shift = pixiLinePositionYShift(font);
  return lineBaselineRefY - (font.lineHeight + shift) * scale;
}

/**
 * Mirror of PixiJS `AbstractBitmapTextPipe._updateContext`'s
 * `linePositionYShift`: the extra vertical centering it adds to every glyph
 * (font units). `(lineHeight − fontMetrics.fontSize) / 2`, clamped to 0 when
 * it would lift glyphs above the baseLineOffset. We never set `style.lineHeight`
 * on the per-run BitmapText, so PixiJS uses `font.lineHeight` /
 * `font.fontMetrics.fontSize` here — read the same two off the BitmapFont.
 */
function pixiLinePositionYShift(font: PIXI.BitmapFont): number {
  const fontSizeFu = font.fontMetrics?.fontSize ?? font.baseMeasurementFontSize;
  let shift = (font.lineHeight - fontSizeFu) / 2;
  if (shift - font.baseLineOffset < 0) shift = 0;
  return shift;
}

/**
 * Resolve the BitmapFont registered under `msdfBitmapCacheKeyFromFamily`
 * (shapes/text/keys.ts) via PixiJS's global `Cache`. Returns null when the
 * bake hasn't completed yet (caller falls back to the lineTopY default).
 */
export function lookupBitmapFont(bitmapFontFamily: string): PIXI.BitmapFont | null {
  const key = msdfBitmapCacheKeyFromFamily(bitmapFontFamily);
  if (!PIXI.Cache.has(key)) return null;
  return (PIXI.Cache.get(key) as PIXI.BitmapFont | undefined) ?? null;
}
