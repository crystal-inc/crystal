import { InvalidPaintError, isValidHex } from '../../paint';

/** A parsed hex normalized to lowercase with `#rgb` shorthand expanded to `#rrggbb`. */
const normalizeHex = (hex: string): string => {
  const h = hex.toLowerCase();
  if (h.length === 4) {
    // #rgb → #rrggbb (leave the leading '#', duplicate each nibble).
    return `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}`;
  }
  return h;
};

/** One 0..1 channel → a 2-digit lowercase hex byte. */
const hexByte = (c: number): string =>
  Math.round(c * 255)
    .toString(16)
    .padStart(2, '0');

/**
 * Convert a CSS hex color to Penpot's fill convention: Penpot carries the color as
 * a 6-digit hex STRING on `fillColor`, with the alpha pulled out as a separate
 * `fillOpacity` (0..1).
 *
 * Accepts `#rgb`, `#rrggbb`, and `#rrggbbaa` (case-insensitive). The alpha pair of
 * an 8-digit hex becomes `fillOpacity`; `#rgb`/`#rrggbb` map to `fillOpacity: 1`.
 * Throws the shared {@link InvalidPaintError} on any malformed input.
 */
export function neutralHexToPenpot(hex: string): {
  fillColor: string;
  fillOpacity: number;
} {
  if (!isValidHex(hex))
    throw new InvalidPaintError(`invalid hex color: "${hex}"`);
  const h = normalizeHex(hex);
  return {
    fillColor: h.slice(0, 7),
    fillOpacity: h.length === 9 ? parseInt(h.slice(7, 9), 16) / 255 : 1,
  };
}

/**
 * Inverse of {@link neutralHexToPenpot}: Penpot's `fillColor` (6-digit hex) + a
 * separate `fillOpacity` (0..1) back to a CSS hex string. Emits `#rrggbb` when
 * fully opaque; appends the alpha pair (`#rrggbbaa`) only when `fillOpacity < 1`.
 * Lowercase, `#rgb` shorthand normalized to its 6-digit form.
 */
export function penpotColorToNeutralHex(
  fillColor: string,
  fillOpacity = 1,
): string {
  const rgb = normalizeHex(fillColor).slice(0, 7);
  return fillOpacity < 1 ? `${rgb}${hexByte(fillOpacity)}` : rgb;
}
