import type { LetterSpacingValue, LineHeightValue } from './types';
import { graphemeBoundaries } from './graphemeBoundaries';

/**
 * Typographic-default multiplier applied when lineHeight is `{ unit: 'auto' }`.
 * Matches CSS's `line-height: normal` for most western fonts.
 */
export const AUTO_LINE_HEIGHT_MULTIPLIER = 1.2;

/**
 * Resolve a `lineHeight` mark value to a pixel height.
 *
 * - `auto`     → fontSize * 1.2
 * - `px`       → value (clamped to 0 minimum)
 * - `percent`  → fontSize * (value / 100)
 */
export function resolveLineHeight(value: LineHeightValue | undefined, fontSize: number): number {
  if (!value || value.unit === 'auto') return fontSize * AUTO_LINE_HEIGHT_MULTIPLIER;
  if (value.unit === 'px') return Math.max(0, value.value);
  return fontSize * (value.value / 100);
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
    return text.replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return text;
}

export interface MeasureContext {
  font: string;
  measureText(text: string): { width: number };
}

/**
 * Estimate text width when no canvas is available (jsdom / SSR). The 0.6
 * coefficient is a reasonable average for proportional fonts at common sizes.
 */
export class EstimatedMeasureContext implements MeasureContext {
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
let measureCtx: MeasureContext | null = null;

/**
 * Lazy-initialized Canvas 2D context used as the text metrics source. Falls
 * back to {@link EstimatedMeasureContext} when neither OffscreenCanvas nor a
 * DOM canvas is available (jsdom without the `canvas` package).
 */
export function getMeasureContext(): MeasureContext {
  if (measureCtx) return measureCtx;
  let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
  if (typeof OffscreenCanvas !== 'undefined') {
    measureCanvas = new OffscreenCanvas(1, 1);
    ctx = measureCanvas.getContext('2d');
  } else if (typeof document !== 'undefined') {
    measureCanvas = document.createElement('canvas');
    ctx = measureCanvas.getContext('2d');
  }
  measureCtx = ctx ?? new EstimatedMeasureContext();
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
  ctx: MeasureContext,
  text: string,
  letterSpacing: number,
): number {
  if (text.length === 0) return 0;
  const base = ctx.measureText(text).width;
  if (letterSpacing === 0) return base;
  const graphemeCount = graphemeBoundaries(text).length;
  return base + Math.max(0, graphemeCount - 1) * letterSpacing;
}
