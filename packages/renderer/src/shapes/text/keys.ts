/**
 * Single source of truth for MSDF bitmap-font Cache/registry key strings.
 *
 * Three conventions live here, and they MUST round-trip:
 *
 *   A) BitmapFont family name: `${family}-${weight}-${normal|italic}-MSDF`
 *      — `msdfBitmapFontFamily`. This is the `BitmapFontData.fontFamily`
 *      PixiJS resolves through `BitmapFont.install`.
 *   B) PixiJS Cache key: the family name (A) + `-bitmap` suffix —
 *      `msdfBitmapCacheKey` (from a tuple) / `msdfBitmapCacheKeyFromFamily`
 *      (from an already-built family string). Defined in terms of A so the
 *      two can never drift.
 *   C) Inverse parse of A back to `{ family, weight, italic }` —
 *      `parseMsdfBitmapFontFamily`.
 *
 * The forward builder (A) and the inverse parser (C) are co-located here
 * precisely so the round-trip is provably consistent: any drift between
 * "how we name the font" and "how we read the name back" is a SILENT PixiJS
 * Cache miss (the font resolves to nothing). Keeping both in one file means
 * a change to one is impossible to make without seeing the other.
 *
 * Renderer-internal: this is a PixiJS/rendering concern, NOT a font-identity
 * concern. The font-identity tuple key lives in `@repo/engine/nodes`
 * (`fontTupleKey`); this module is about how that identity is encoded into
 * PixiJS Cache + BitmapFont names.
 */
import { type BitmapFont, Cache } from 'pixi.js';

/** Convention A — the PixiJS BitmapFont family name for a font tuple. */
export function msdfBitmapFontFamily(family: string, weight: number, italic: boolean): string {
  return `${family}-${weight}-${italic ? 'italic' : 'normal'}-MSDF`;
}

/**
 * Convention B — the PixiJS Cache key for an already-built BitmapFont family
 * name (convention A). Use this at sites that already hold the family string
 * (returned by `getMsdfFontFamily`, threaded through bake inputs, …).
 */
export function msdfBitmapCacheKeyFromFamily(bitmapFontFamily: string): string {
  return `${bitmapFontFamily}-bitmap`;
}

/**
 * Convention B — the PixiJS Cache key for a font tuple. Defined in terms of
 * convention A so the family name and the cache key can never drift.
 */
export function msdfBitmapCacheKey(family: string, weight: number, italic: boolean): string {
  return msdfBitmapCacheKeyFromFamily(msdfBitmapFontFamily(family, weight, italic));
}

/**
 * Convention C — inverse of `msdfBitmapFontFamily`. Parses a BitmapFont
 * family name back into its `{ family, weight, italic }` tuple.
 *
 * Anchored at the END (`-\d+-(normal|italic)-MSDF$`), so a hyphenated CSS
 * family name (e.g. `Noto Sans`, `PT-Sans`) round-trips correctly — the
 * regex only strips the trailing `-weight-slant-MSDF` segment.
 *
 * Fallbacks preserve the prior `deriveCss*` behavior on no-match: the input
 * string is returned as the family, weight defaults to 400, italic to false.
 */
export function parseMsdfBitmapFontFamily(s: string): { family: string; weight: number; italic: boolean } {
  const m = s.match(/-(\d+)-(normal|italic)-MSDF$/);
  return {
    family: s.replace(/-\d+-(normal|italic)-MSDF$/, ''),
    weight: m ? parseInt(m[1]!, 10) : 400,
    italic: /-italic-MSDF$/.test(s),
  };
}

/**
 * Folded form of the repeated `Cache.has(key) ? Cache.get(key) as BitmapFont
 * : undefined` lookup idiom, keyed by an already-built BitmapFont family name
 * (convention A). Returns the cached BitmapFont, or `undefined` when the bake
 * hasn't landed in PixiJS's Cache yet. `Cache?.has` is guarded so unit tests
 * that stub PixiJS down (no `Cache.has`) get `undefined` rather than throwing.
 */
export function getCachedMsdfBitmapFontByFamily(
  bitmapFontFamily: string,
): BitmapFont | undefined {
  const key = msdfBitmapCacheKeyFromFamily(bitmapFontFamily);
  if (!Cache?.has?.(key)) return undefined;
  return Cache.get(key) as BitmapFont | undefined;
}

/**
 * Same lookup keyed by a `(family, weight, italic)` tuple. Delegates to
 * {@link getCachedMsdfBitmapFontByFamily} so the peek idiom has one home.
 */
export function getCachedMsdfBitmapFont(
  family: string,
  weight: number,
  italic: boolean,
): BitmapFont | undefined {
  return getCachedMsdfBitmapFontByFamily(msdfBitmapFontFamily(family, weight, italic));
}
