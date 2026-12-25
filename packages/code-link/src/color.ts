// Colours as every module compares them: `#rrggbb`, and `#rrggbbaa` when the
// colour is not opaque. Alpha is part of a colour; losing it changes the design.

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
 * A colour as CSS spells it, in canonical hex: `#rgb`, `#rgba`, `#rrggbb`,
 * `#rrggbbaa`, `rgb()` and `rgba()`. Anything else (a keyword, `hsl()`, a token
 * reference, another colour space) is null: not a colour this package can state.
 */
export function cssHex(css: unknown): string | null {
  if (typeof css !== 'string') return null;
  const text = css.trim().toLowerCase();
  const digits = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)?.[1];
  if (digits) {
    const full =
      digits.length < 6 ? [...digits].map((d) => d + d).join('') : digits;
    return (
      '#' + (full.endsWith('ff') && full.length === 8 ? full.slice(0, 6) : full)
    );
  }
  const m =
    /^rgba?\(\s*([\d.]+)(?:\s*,\s*|\s+)([\d.]+)(?:\s*,\s*|\s+)([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/.exec(
      text,
    );
  if (!m) return null;
  const channels = [m[1], m[2], m[3]].map(Number);
  const alpha = m[4] === undefined ? 1 : Number(m[4]) / (m[5] ? 100 : 1);
  if (![...channels, alpha].every(Number.isFinite)) return null;
  const a = hex2(alpha * 255);
  return '#' + channels.map(hex2).join('') + (a === 'ff' ? '' : a);
}
