import type { LetterSpacingValue, LineHeightValue } from './types';
import { graphemeBoundaries } from './graphemeBoundaries';
import type { TextMeasureContext } from '../../geometry-projection/environment';

/**
 * The in-thread APPROXIMATION of `lineHeight: { unit: 'auto' }`, and nothing
 * more (CRY-165).
 *
 * **It is not the authority for Auto line height and must never be used as
 * one.** Auto line height is a property of the FONT — it comes out of the
 * face's own ascent, descent and line gap, so it differs per family and per
 * cut. The authority is render-core's SkParagraph layout, reached through
 * `TextLayoutMetricsProvider`; for Inter at 100 px that layout reports 121.0,
 * where this constant would say 120. A box sized from this number is a box
 * that does not fit its own glyphs, which is the defect CRY-165 exists to
 * remove, and no sizing path reads it any more.
 *
 * What still reads it, and why each is legitimate:
 * - the in-thread `layoutTextDoc` pipeline, which serves caret and selection
 *   POSITIONS when render-core's snapshot has not arrived for a node yet, and
 *   is superseded by that snapshot as soon as it has;
 * - `createAutoBothTextSeed`, for the one pre-measurement frame of a
 *   click-created node, before the geometry projection replaces the whole box
 *   with the measured one;
 * - an explicit `GeometryProjectionEnvironment`'s own interim provider, which
 *   declares its approximation in its hashed profile.
 */
export const APPROXIMATE_LINE_HEIGHT_RATIO = 1.2;

/**
 * Default font size (px) used as the cold-start fallback when no `fontSize`
 * mark is resolvable — empty-paragraph line-height seeding (`layout.ts`) and
 * caret sizing with no adjacent run (`caretPosition.ts`). Matches the text
 * schema's default `fontSize`.
 */
export const DEFAULT_FONT_SIZE = 16;

/**
 * Fraction of a line's block size, from its own top, at which the IN-THREAD
 * layout places the baseline absent real font ascent/descent metrics.
 *
 * Same standing as {@link APPROXIMATE_LINE_HEIGHT_RATIO}: an approximation for
 * the position pipeline, never the authority. Auto-layout baseline alignment
 * reads `TextLayoutMetrics.firstLine.baselineFromTop` — the real baseline of
 * the real line box — and does not come through here.
 *
 * `layout.ts` uses this for every laid-out line's `baseline` field; the interim
 * `createFontTableTextLayoutMetricsProvider` imports it rather than restating
 * the ratio, so the approximation has exactly one definition.
 */
export const APPROXIMATE_BASELINE_RATIO = 0.8;

/**
 * Resolve a `lineHeight` mark value to a pixel height, for the in-thread
 * position pipeline. Sizing does not come through here — see
 * {@link APPROXIMATE_LINE_HEIGHT_RATIO}.
 *
 * - `auto`     → `fontSize * APPROXIMATE_LINE_HEIGHT_RATIO` (an approximation)
 * - `px`       → value (clamped to 0 minimum)
 * - `percent`  → fontSize * (value / 100)
 */
export function resolveLineHeight(
  value: LineHeightValue | undefined,
  fontSize: number,
): number {
  if (value && value.unit === 'px') return Math.max(0, value.value);
  if (value && value.unit === 'percent') return fontSize * (value.value / 100);
  // `auto` (or undefined) path.
  return fontSize * APPROXIMATE_LINE_HEIGHT_RATIO;
}

/**
 * Resolve a `letterSpacing` mark value to extra px between glyphs.
 *
 * - `px`       → value (negative tracking is allowed)
 * - `percent`  → fontSize * (value / 100)
 */
export function resolveLetterSpacing(
  value: LetterSpacingValue | undefined,
  fontSize: number,
): number {
  if (!value) return 0;
  if (value.unit === 'px') return value.value;
  return fontSize * (value.value / 100);
}

/**
 * Apply a textCase transform to a string, exactly as render-core's
 * `apply_text_case` does, because the two must transform the same characters
 * or the caret walks a different string from the one on screen.
 *
 * **`small-caps` is deliberately NOT a transform.** It is an OpenType feature
 * (render-core sets `smcp` on the run's style and shapes the ORIGINAL text);
 * uppercasing here to approximate it was a measurement of a string the painter
 * never draws, and it disagreed with the painter by the full cap-height/x-height
 * difference on every lowercase letter. Removed under CRY-165's cleanup
 * contract rather than corrected, because there was nothing here to correct:
 * the transform is the font's, not the string's.
 */
export function applyTextCase(text: string, textCase: string): string {
  if (textCase === 'upper') return text.toUpperCase();
  if (textCase === 'lower') return text.toLowerCase();
  if (textCase === 'title') {
    // Capitalize the first letter of each word. `\b\w` is ASCII-only, so
    // non-ASCII word-initials (ż, ą, Greek, Cyrillic…) stayed lowercase; match
    // a letter at the start or after a non-(letter/number/underscore) boundary
    // with `\p{L}` + the `u` flag instead.
    return text.replace(/(^|[^\p{L}\p{N}_])(\p{L})/gu, (_m, boundary, letter) =>
      boundary + (letter as string).toUpperCase(),
    );
  }
  return text;
}

/**
 * Nothing measured this text.
 *
 * Thrown by {@link getMeasureContext} when the platform offers no Canvas 2D
 * context at all. It replaces a 0.6-em-per-character estimator that used to
 * stand in here, which was deleted under CRY-165's cleanup contract: a
 * fabricated advance is indistinguishable from a real one at the call site, so
 * it produced captions, carets and wrap points that were confidently wrong and
 * attributable to nothing. Failing is louder and cheaper to find.
 *
 * No production path can reach it. Every browser this ships in has
 * `OffscreenCanvas` or a DOM canvas; a caller that runs where neither exists
 * (the offline candidate scorer) supplies its own font-table measure context
 * through `GeometryProjectionEnvironment.createMeasureContext` and never asks
 * for this one.
 */
export class MissingTextMeasureContextError extends Error {
  constructor() {
    super(
      'text measurement: no Canvas 2D context is available, and there is no estimated substitute',
    );
    this.name = 'MissingTextMeasureContextError';
  }
}

let measureCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
let measureCtx: TextMeasureContext | null = null;

/**
 * Lazy-initialized Canvas 2D context used by the IN-THREAD position pipeline
 * (wrap, truncate, caret) when no explicit environment supplies one.
 *
 * This is not, and must not become, a text-SIZING authority — sizing goes
 * through `TextLayoutMetricsProvider`, which is the same layout that paints the
 * glyphs. Canvas 2D remains here because the caret and selection band need
 * SOMETHING to place a glyph boundary with in the frames before render-core's
 * layout snapshot arrives, and a browser's own text measurement is a real
 * measurement of a real font.
 *
 * Throws {@link MissingTextMeasureContextError} when no context can be
 * acquired, rather than substituting an estimate.
 */
export function getMeasureContext(): TextMeasureContext {
  if (measureCtx) return measureCtx;
  let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
  if (typeof OffscreenCanvas !== 'undefined') {
    measureCanvas = new OffscreenCanvas(1, 1);
    ctx = measureCanvas.getContext('2d');
  } else if (typeof document !== 'undefined') {
    measureCanvas = document.createElement('canvas');
    ctx = measureCanvas.getContext('2d');
  }
  if (!ctx) throw new MissingTextMeasureContextError();
  measureCtx = ctx;
  return measureCtx;
}

/**
 * Measure the advance width of a string, optionally with letter-spacing
 * distributed between glyphs. Canvas's `measureText` doesn't include CSS
 * letter-spacing, so we add it manually as `(graphemeCount - 1) * letterSpacing`.
 *
 * The gap count is grapheme-based (not code-unit-based) to stay consistent
 * with `buildRunsFromGlyphs` in `wrap.ts`, which accumulates one letterSpacing
 * gap per grapheme boundary it crosses. For surrogate pairs / combining marks
 * (e.g. `"a😀b"` = 3 graphemes / 4 code units) the two would otherwise disagree
 * by `Δ * letterSpacing`, so wrap-fit and truncation math would diverge from
 * the final `inlineSize` baked into each LayoutRun.
 */
export function measureRunWidth(
  ctx: TextMeasureContext,
  text: string,
  letterSpacing: number,
  segmentGraphemes?: (text: string) => readonly number[],
): number {
  if (text.length === 0) return 0;
  const base = ctx.measureText(text).width;
  if (letterSpacing === 0) return base;
  const graphemeCount = graphemeBoundaries(text, segmentGraphemes).length;
  return base + Math.max(0, graphemeCount - 1) * letterSpacing;
}

/**
 * Per-grapheme cumulative advances for a run, with one `letterSpacing` gap
 * added at each grapheme boundary after the first. Returns the grapheme start
 * offsets, the cumulative advance after each grapheme, and the run's total
 * `inlineSize` (the last advance, or 0 for empty text).
 *
 * **These are not shaped advances, and the name says so** (CRY-165). Measuring
 * each grapheme on its own defeats shaping: it loses the kerning between
 * neighbours — `AV` measures 137.98 shaped and 131.15 apart, `To` 124.51
 * against 116.70 — and it cannot form a ligature at all. So this is an
 * approximation of glyph positions, used only by the in-thread caret/selection
 * pipeline in the frames before render-core's layout snapshot arrives with the
 * real ones. Nothing SIZES a node from it.
 *
 * It is the single source of that per-grapheme walk for BOTH `wrap.ts`'s
 * `buildRunsFromGlyphs` and `truncate.ts`'s `rebuildRun` — the two must agree
 * grapheme-for-grapheme, or wrap-fit and ellipsis-fit drift from the geometry
 * that was laid out. The caller sets `ctx.font` (via `buildCanvasFontString`)
 * first.
 */
export function approximateGraphemeAdvances(
  ctx: TextMeasureContext,
  text: string,
  letterSpacing: number,
  segmentGraphemes?: (text: string) => readonly number[],
): { graphemeStarts: number[]; glyphAdvances: number[]; inlineSize: number } {
  const graphemeStarts = graphemeBoundaries(text, segmentGraphemes);
  const glyphAdvances: number[] = [];
  let prev = 0;
  let cumWidth = 0;
  for (let g = 0; g < graphemeStarts.length; g++) {
    const end = g + 1 < graphemeStarts.length ? graphemeStarts[g + 1]! : text.length;
    const segWidth = ctx.measureText(text.slice(prev, end)).width;
    cumWidth += segWidth + (g > 0 ? letterSpacing : 0);
    glyphAdvances.push(cumWidth);
    prev = end;
  }
  const inlineSize =
    graphemeStarts.length === 0 ? 0 : glyphAdvances[glyphAdvances.length - 1]!;
  return { graphemeStarts, glyphAdvances, inlineSize };
}
