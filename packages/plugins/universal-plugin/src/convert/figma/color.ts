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

const channel = (hex: string, start: number): number =>
  parseInt(hex.slice(start, start + 2), 16) / 255;

/**
 * Convert a CSS hex color to Figma's paint convention: r/g/b (0..1) on `color`,
 * with alpha carried separately as the paint's `opacity` (0..1).
 *
 * Accepts `#rgb`, `#rrggbb`, and `#rrggbbaa` (case-insensitive). Throws the shared
 * {@link InvalidPaintError} on any malformed input.
 */
export function hexToFigmaRGB(hex: string): {
  color: { r: number; g: number; b: number };
  opacity: number;
} {
  if (!isValidHex(hex))
    throw new InvalidPaintError(`invalid hex color: "${hex}"`);
  const h = normalizeHex(hex);
  return {
    color: { r: channel(h, 1), g: channel(h, 3), b: channel(h, 5) },
    opacity: h.length === 9 ? channel(h, 7) : 1,
  };
}

/** One 0..1 channel → a 2-digit lowercase hex byte. */
const hexByte = (c: number): string =>
  Math.round(c * 255)
    .toString(16)
    .padStart(2, '0');

/**
 * Inverse of {@link hexToFigmaRGB}: Figma's r/g/b (0..1) + a separate `opacity`
 * (0..1) back to a CSS hex string. Emits `#rrggbb` when fully opaque; appends the
 * alpha pair (`#rrggbbaa`) only when `opacity < 1`. Lowercase, always 2 digits per
 * channel.
 */
export function figmaRGBToHex(
  color: { r: number; g: number; b: number },
  opacity = 1,
): string {
  const rgb = `#${hexByte(color.r)}${hexByte(color.g)}${hexByte(color.b)}`;
  return opacity < 1 ? `${rgb}${hexByte(opacity)}` : rgb;
}
