/**
 * CSS `unicode-range` parsing — a dependency-free leaf module.
 *
 * Both `fonts/fontLoader.ts` (lazy subset fetch) and
 * `harfbuzzjs/fontRegistry.ts` (per-codepoint typeface routing) need to turn a
 * CSS `unicode-range` descriptor into `[start, end]` codepoint pairs. They used
 * to carry byte-identical copies (the registry's copy existed only to dodge a
 * fontLoader → registry import cycle). This module is that single
 * implementation; importing it from both removes the duplication AND the cycle
 * because it depends on nothing.
 *
 * On EMPTY / no-match input this returns `[]` (the registry's historical
 * semantic). The fontLoader's full-Unicode default — `[[0, 0x10FFFF]]` when a
 * subset declares no usable range — is applied at the fontLoader call site, NOT
 * here, so the two consumers' behaviors stay exactly as they were.
 */

/** A `U+XXXX[-YYYY]` token, with `?` wildcards. Global so the caller matchAll's. */
const UNICODE_RANGE_TOKEN_PATTERN = /U\+([0-9A-Fa-f?]+)(?:-([0-9A-Fa-f?]+))?/g;

/**
 * Parse a CSS `unicode-range` descriptor into `[start, end]` codepoint pairs.
 * Handles:
 *   - Single codepoint: `U+0041` → `[[0x41, 0x41]]`
 *   - Range: `U+0000-007F` → `[[0, 0x7F]]`
 *   - Wildcard: `U+25??` → `[[0x2500, 0x25FF]]` (`?` → `0` low / `F` high)
 *   - Comma list: `U+0100-017F, U+1E00-1EFF` → both ranges
 *
 * Empty / no matches returns `[]` — callers decide whether "no declared range"
 * means full coverage (fontLoader) or no coverage (registry).
 */
export function parseCssUnicodeRange(rangeText: string): [number, number][] {
  const out: [number, number][] = [];
  for (const match of rangeText.matchAll(UNICODE_RANGE_TOKEN_PATTERN)) {
    const startHex = match[1]!;
    const endHex = match[2];
    const start = parseInt(startHex.replace(/\?/g, '0'), 16);
    const end = endHex
      ? parseInt(endHex.replace(/\?/g, 'F'), 16)
      : startHex.includes('?')
        ? parseInt(startHex.replace(/\?/g, 'F'), 16)
        : start;
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      out.push([start, end]);
    }
  }
  return out;
}

/** True if `codepoint` is covered by any of the parsed ranges. */
export function rangesCover(
  ranges: ReadonlyArray<readonly [number, number]>,
  codepoint: number,
): boolean {
  for (const [start, end] of ranges) {
    if (codepoint >= start && codepoint <= end) return true;
  }
  return false;
}
