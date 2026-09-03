/**
 * A Canvas 2D **text measurement** stand-in for jsdom, which ships no canvas
 * implementation at all.
 *
 * This is a test double for a missing browser API, and that is the whole of
 * what it is. It used to live in production source as the estimated measure
 * context — a 0.6-em-per-character guess that `getMeasureContext()` returned
 * when it could not acquire a real context — where it was reachable by anything
 * that measured text and indistinguishable from a real measurement at the call
 * site.
 * CRY-165 deleted it from there; the arithmetic is reproduced here, unchanged,
 * so the in-thread wrap / truncate / caret suites keep measuring the same
 * deterministic widths they always have.
 *
 * It is installed ONLY when the environment offers no working 2D context, so a
 * real browser (the product's Playwright suites) keeps its real measurements.
 *
 * It installs itself as a global `OffscreenCanvas` rather than by patching
 * `HTMLCanvasElement.prototype.getContext`, and that choice is load-bearing:
 * `getMeasureContext()` prefers `OffscreenCanvas`, while the container-label
 * measurer (`createCanvasLabelMeasurer`) only ever reaches for a DOM canvas.
 * Patching the DOM canvas would hand labels a measurement they do not have in
 * jsdom today and quietly move every label's geometry — a text-measurement
 * stand-in must not change what the chrome suites are testing.
 *
 * A near-identical copy lives at
 * `packages/client/product/__tests__/_setup/canvasTextMeasurement.ts`, for that
 * package's jsdom project. Deliberately a copy: sharing it would mean either a
 * setup file reaching into another workspace's `__tests__`, or publishing a
 * side-effecting jsdom shim out of this package's `src/` — more machinery than
 * sixty lines of stand-in for a missing browser API is worth.
 */

const DEFAULT_AVERAGE_CHAR_WIDTH = 8;
const AVERAGE_CHAR_WIDTH_RATIO = 0.6;

class FixedRatioTextMeasurementContext {
  private _font = '';
  private averageCharWidth = DEFAULT_AVERAGE_CHAR_WIDTH;

  get font(): string {
    return this._font;
  }

  set font(value: string) {
    this._font = value;
    const match = value.match(/(\d+)px/);
    if (match) {
      this.averageCharWidth = parseInt(match[1]!, 10) * AVERAGE_CHAR_WIDTH_RATIO;
    }
  }

  measureText(text: string): { width: number } {
    return { width: text.length * this.averageCharWidth };
  }
}

function measuresText(context: unknown): boolean {
  const candidate = context as { measureText?: (text: string) => { width: number } } | null;
  if (!candidate || typeof candidate.measureText !== 'function') return false;
  try {
    return Number.isFinite(candidate.measureText('x').width);
  } catch {
    return false;
  }
}

function environmentAlreadyMeasuresText(): boolean {
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      return measuresText(new OffscreenCanvas(1, 1).getContext('2d'));
    }
  } catch {
    return false;
  }
  try {
    if (typeof document !== 'undefined') {
      return measuresText(document.createElement('canvas').getContext('2d'));
    }
  } catch {
    return false;
  }
  return false;
}

if (!environmentAlreadyMeasuresText() && typeof OffscreenCanvas === 'undefined') {
  class TextMeasurementOffscreenCanvas {
    getContext(contextId: string): FixedRatioTextMeasurementContext | null {
      return contextId === '2d' ? new FixedRatioTextMeasurementContext() : null;
    }
  }
  (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas =
    TextMeasurementOffscreenCanvas;
}
