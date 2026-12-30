// Colours as every module compares them: `#rrggbb`, and `#rrggbbaa` when the
// colour is not opaque. Alpha is part of a colour; losing it changes the design.

import { cssToRgba, rgbaToHex8 } from '@repo/paint';

const hex2 = (v: number) =>
  Math.max(0, Math.min(255, Math.round(v)))
    .toString(16)
    .padStart(2, '0');

/** `#rrggbb` of a packed colour, with its alpha (0-255) when it is not opaque. */
export function packedHex(rgb: number, alpha = 255): string {
  return (
    '#' + rgb.toString(16).padStart(6, '0') + (alpha < 255 ? hex2(alpha) : '')
  );
}

/**
 * A colour as CSS spells it, in canonical hex: hex digits, or a function of any
 * colour space (`rgb()`, `oklch()`, `color()`…), which is how a browser answers
 * for a computed colour. What sRGB cannot show is cut off channel by channel, as
 * the browser paints it there. A name is null, for a text may read "Tan", and so
 * is a reference (`var()`, a token): neither is a value yet.
 */
export function cssHex(css: unknown): string | null {
  if (typeof css !== 'string' || !/^\s*(?:#|[a-z]+\()/i.test(css)) return null;
  const color = cssToRgba(css.trim());
  return color ? rgbaToHex8(color).replace(/^(#.{6})ff$/, '$1') : null;
}
