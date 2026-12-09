/**
 * CSS generic font families — placeholders that map to whatever the renderer
 * picks for that category, not a real font we can load. When the document
 * declares `font-family: "Bebas Neue", sans-serif`, the designer's intent is
 * "Bebas Neue" — the generic is just the browser's fallback chain. We honour
 * that intent and skip generics when picking the primary family.
 *
 * Source: https://developer.mozilla.org/en-US/docs/Web/CSS/font-family#generic-name
 */
const CSS_GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'math',
  'emoji',
  'fangsong',
]);

/**
 * Pick the primary font family from an SVG / CSS `font-family` value.
 *
 * Handles three things importers tend to get wrong:
 *   1. Quoted multi-word names — `"Bebas Neue"` → `Bebas Neue` (importers
 *      commonly fail to detect these when quoted; we strip the quotes).
 *   2. Fallback chains — `"Custom", Arial, sans-serif` → `Custom` (we want
 *      the intended font, not the fallback the browser would render with).
 *   3. Generic families — `sans-serif` alone returns `sans-serif`, but in a
 *      mixed list the generics are skipped in favour of a real family.
 *
 * Returns the `fallback` argument when the value is empty / undefined or
 * contains only empty entries.
 */
export function parseFontFamily(
  raw: string | undefined,
  fallback: string,
): string {
  if (!raw) return fallback;

  const candidates = raw
    .split(',')
    .map((s) =>
      s
        .trim()
        .replace(/^['"]|['"]$/g, '')
        .trim(),
    )
    .filter(Boolean);

  if (candidates.length === 0) return fallback;

  const realFont = candidates.find(
    (c) => !CSS_GENERIC_FAMILIES.has(c.toLowerCase()),
  );
  return realFont ?? candidates[0]!;
}
