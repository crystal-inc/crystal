import { cssToRgba } from '@repo/paint';
import type { Fill, Stroke } from '@repo/paint';

/**
 * Convert an SVG `fill` or `stroke` value to a Fill or Stroke payload.
 *
 * - `"none"` → undefined (no fill/stroke at all)
 * - `"currentColor"` → resolved via `currentColor` argument
 * - `"#hex"`, `"rgb(...)"`, `"hsl(...)"`, named colors → solid paint via cssToRgba
 * - `"url(#id)"` → undefined here (caller resolves via gradient lookup)
 */
export function convertSolidPaint(value: string, opacity: number, currentColor: string): Fill | undefined {
  const v = value.trim();
  if (v === 'none' || v === '') return undefined;
  if (v.startsWith('url(')) return undefined;

  const colorString = v === 'currentColor' ? currentColor : v;
  const rgba = cssToRgba(colorString);
  if (!rgba) return undefined;

  return {
    paint: { type: 'solid', color: { ...rgba, a: rgba.a * opacity } },
    opacity: 1,
    visible: true,
    blendMode: 'normal',
  };
}

export function convertSolidStroke(
  value: string,
  width: number,
  opacity: number,
  currentColor: string,
): Stroke | undefined {
  const fill = convertSolidPaint(value, opacity, currentColor);
  if (!fill) return undefined;
  return {
    paint: fill.paint,
    width,
    opacity: 1,
    position: 'center',
    visible: true,
    blendMode: 'normal',
  };
}
