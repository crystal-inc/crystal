import { InvalidPaintError, isValidHex } from '../../paint';
import type { CrystalRGBA } from '../../backends/crystal/surface';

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
 * Convert a CSS hex color to crystal's `CrystalRGBA` (every channel 0..1). Alpha
 * rides in `a` — crystal paints carry the color's own alpha on the channel, not
 * on a separate paint-level opacity.
 *
 * Accepts `#rgb`, `#rrggbb`, and `#rrggbbaa` (case-insensitive). Throws the
 * shared {@link InvalidPaintError} on malformed input (regex from `src/paint.ts`).
 */
export function hexToCrystalRGBA(hex: string): CrystalRGBA {
  if (!isValidHex(hex))
    throw new InvalidPaintError(`invalid hex color: "${hex}"`);
  const h = normalizeHex(hex);
  return {
    r: channel(h, 1),
    g: channel(h, 3),
    b: channel(h, 5),
    a: h.length === 9 ? channel(h, 7) : 1,
  };
}

/** One 0..1 channel → a 2-digit lowercase hex byte. */
const hexByte = (c: number): string =>
  Math.round(c * 255)
    .toString(16)
    .padStart(2, '0');

/**
 * Inverse of {@link hexToCrystalRGBA}: a `CrystalRGBA` back to a CSS hex string.
 * Emits `#rrggbb` when fully opaque; appends the alpha pair (`#rrggbbaa`) only
 * when `a < 1`. Lowercase, always 2 digits per channel.
 */
export function crystalRGBAToHex(c: CrystalRGBA): string {
  const rgb = `#${hexByte(c.r)}${hexByte(c.g)}${hexByte(c.b)}`;
  return c.a < 1 ? `${rgb}${hexByte(c.a)}` : rgb;
}
