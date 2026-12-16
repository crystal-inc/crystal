import { rgbaToHex, rgbaToHex8 } from '../conversions/hex';
import { parseColorString } from '../conversions/parse';
import type { RGBA } from '../types/rgba';
import { firstExact } from './exact';
import { cssError, fail, ok, type CssParseResult } from './result';
import { formatCssNumber } from './syntax';

export const EXPECTED_COLOR = '<color>';

const OUT_OF_GAMUT = 'converted out of sRGB gamut';

/**
 * Reads one CSS Color 4 value: hex (3, 4, 6 or 8 digits), `rgb()`, `hsl()`,
 * `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()`, `color(srgb|display-p3|…)`,
 * a named colour or `transparent`. The result is straight sRGB 0–1 at full
 * precision, the value the text names: `#121212` reads as 18/255, exactly
 * what the `.crystal` v1 hex reader stores. Rounding to a text format's
 * precision is that format's concern. A colour outside sRGB is clipped per
 * channel and reported as a note, not an error.
 */
export function parseCssColor(text: string): CssParseResult<RGBA> {
  const raw = text.trim();
  if (/^currentcolor$/i.test(raw)) {
    return fail(
      cssError(
        EXPECTED_COLOR,
        raw,
        undefined,
        'currentColor has no value here; write the colour itself',
      ),
    );
  }
  const parsed = raw ? parseColorString(raw) : undefined;
  if (!parsed) return fail(cssError(EXPECTED_COLOR, raw));
  const channels = [
    parsed.r ?? 0,
    parsed.g ?? 0,
    parsed.b ?? 0,
    parsed.alpha ?? 1,
  ];
  if (!channels.every(Number.isFinite))
    return fail(cssError(EXPECTED_COLOR, raw));
  const clipped = channels.map((v) => Math.min(1, Math.max(0, v)));
  // Tolerate float noise from a conversion that lands on the gamut edge.
  const outOfGamut = channels.some((v, i) => Math.abs(v - clipped[i]!) > 1e-6);
  const [r, g, b, a] = clipped as [number, number, number, number];
  return ok({ r, g, b, a }, outOfGamut ? [{ message: OUT_OF_GAMUT }] : []);
}

function hexOf(color: RGBA): string {
  return color.a === 1 ? rgbaToHex(color) : rgbaToHex8(color);
}

function srgbOf(color: RGBA): string {
  const [r, g, b] = [color.r, color.g, color.b].map((v) => formatCssNumber(v));
  const alpha = color.a === 1 ? '' : ` / ${formatCssNumber(color.a)}`;
  return `color(srgb ${r} ${g} ${b}${alpha})`;
}

/**
 * Prints a colour exactly: hex when hex reads back to the same model value,
 * otherwise `color(srgb r g b / a)` (4 decimals). `null` when the value is
 * not a model colour (a channel outside 0–1) or neither form reads back to it
 * (more than 4 decimals that are not an 8-bit channel).
 */
export function printCssColor(color: RGBA): string | null {
  const channels = [color.r, color.g, color.b, color.a];
  if (!channels.every((v) => Number.isFinite(v) && v >= 0 && v <= 1))
    return null;
  return firstExact(color, [hexOf(color), srgbOf(color)], parseCssColor);
}
