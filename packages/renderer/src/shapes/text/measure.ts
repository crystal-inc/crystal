import type { LetterSpacingValue, LineHeightValue } from './types';
import { graphemeBoundaries } from './graphemeBoundaries';
import type { TextMeasureContext } from '../../geometry-projection/environment';

/**
 * Typographic-default multiplier applied when lineHeight is `{ unit: 'auto' }`.
 * Matches CSS's `line-height: normal` rough average for western fonts. Real
 * per-font line heights vary (Inter ≈ 1.205, Roboto ≈ 1.17, Pacifico ≈ 1.3);
 * `auto` uses this constant as its single line-height model.
 */
export const AUTO_LINE_HEIGHT_MULTIPLIER = 1.2;

/**
 * Default font size (px) used as the cold-start fallback when no `fontSize`
 * mark is resolvable — empty-paragraph line-height seeding (`layout.ts`) and
 * caret sizing with no adjacent run (`caretPosition.ts`). Matches the text
 * schema's default `fontSize`.
 */
export const DEFAULT_FONT_SIZE = 16;

/**
 * Fraction of a line's block size, from its own top, at which this codebase
 * currently PLACES the baseline absent real font ascent/descent metrics.
 * `layout.ts` uses this for every laid-out line's `baseline` field; anything
 * else that needs a baseline approximation (there is currently one other
 * caller — the interim `createFontTableTextLayoutMetricsProvider`) imports
 * this constant rather than restating the ratio, so there is exactly one
 * place stating the policy for the cleanup contract in the
 * text-auto-box-metrics spec to remove once real font metrics replace it.
 */
export const APPROXIMATE_BASELINE_RATIO = 0.8;

/**
 * Resolve a `lineHeight` mark value to a pixel height.
 *
 * - `auto`     → `fontSize * AUTO_LINE_HEIGHT_MULTIPLIER` (1.2)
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
  return fontSize * AUTO_LINE_HEIGHT_MULTIPLIER;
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
 * Apply a textCase transform to a string. `small-caps` falls back to uppercase
 * for v1 — font-feature-settings rendering is not wired yet.
 */
export function applyTextCase(text: string, textCase: string): string {
  if (textCase === 'upper' || textCase === 'small-caps') return text.toUpperCase();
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
 * Estimate text width when no canvas is available (jsdom / SSR). The 0.6
 * coefficient is a reasonable average for proportional fonts at common sizes.
 */
class EstimatedMeasureContext implements TextMeasureContext {
  private _font = '';
  private avgCharWidth = 8;

  get font(): string {
    return this._font;
  }

  set font(f: string) {
    this._font = f;
    const match = f.match(/(\d+)px/);
    if (match) this.avgCharWidth = parseInt(match[1]!, 10) * 0.6;
  }

  measureText(text: string): { width: number } {
    return { width: text.length * this.avgCharWidth };
  }
}

let measureCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
let measureCtx: TextMeasureContext | null = null;

/**
 * Lazy-initialized Canvas 2D context used as the text metrics source. Falls
 * back to {@link EstimatedMeasureContext} when neither OffscreenCanvas nor a
 * DOM canvas is available (jsdom without the `canvas` package).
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
  if (ctx) {
    measureCtx = ctx;
    return measureCtx;
  }
  // No real 2D context (jsdom without `canvas`, or a transient acquisition
  // failure). Return an estimator but DON'T memoize it — a one-off null
  // shouldn't permanently pin a real session to estimated (0.6-em) metrics;
  // the next call retries acquiring a real context.
  return new EstimatedMeasureContext();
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
 * This is the single source of the per-grapheme metrics walk that BOTH
 * `wrap.ts`'s `buildRunsFromGlyphs` and `truncate.ts`'s `rebuildRun` need — the
 * two must agree glyph-for-glyph or wrap-fit / ellipsis-fit drift from the
 * laid-out geometry. The caller sets `ctx.font` (via `buildCanvasFontString`)
 * first. Per-grapheme segment measurement accepts kerning loss between
 * graphemes (sub-pixel for the Canvas2D v1 backend); a shaping engine would
 * return per-glyph advances directly.
 */
export function computeGlyphAdvances(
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
