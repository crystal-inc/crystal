/**
 * Deterministic Canvas 2D text measurement for jsdom. It installs only when no
 * working 2D context exists and uses `OffscreenCanvas` so unrelated DOM-canvas
 * consumers keep their normal no-canvas behavior.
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
      this.averageCharWidth =
        parseInt(match[1]!, 10) * AVERAGE_CHAR_WIDTH_RATIO;
    }
  }

  measureText(text: string): { width: number } {
    return { width: text.length * this.averageCharWidth };
  }
}

function measuresText(context: unknown): boolean {
  const candidate = context as {
    measureText?: (text: string) => { width: number };
  } | null;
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

if (
  !environmentAlreadyMeasuresText() &&
  typeof OffscreenCanvas === 'undefined'
) {
  class TextMeasurementOffscreenCanvas {
    getContext(contextId: string): FixedRatioTextMeasurementContext | null {
      return contextId === '2d' ? new FixedRatioTextMeasurementContext() : null;
    }
  }
  (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas =
    TextMeasurementOffscreenCanvas;
}
