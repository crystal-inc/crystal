/**
 * Convert the app's `FONT_LIST` (designer-visible catalog) into a
 * `FontManifest` the renderer's lazy `FontLoader` can consume.
 *
 * Routes through **Fontsource** — a community-maintained npm mirror of
 * Google Fonts that publishes every family as a pre-decompressed TTF on
 * jsdelivr's CDN. Two reasons we go through fontsource instead of Google
 * Fonts CSS2 directly:
 *
 *   1. **HarfBuzz can't read WOFF2.** Google Fonts CDN serves WOFF2 by
 *      default and `harfbuzzjs@1.x` ships without the brotli decompressor
 *      its `Face` parser would need. Glyph outline extraction therefore
 *      returns empty paths. The bug is
 *      silent end-to-end (no exceptions, all the success-path logging
 *      fires) and rendered text is invisible. Fontsource's TTFs sidestep
 *      this — bytes arrive in the format HarfBuzz parses directly.
 *
 *   2. **Stable URL pattern, predictable per (family, weight, style, subset).**
 *      Google's CDN rotates binary URLs per font version (`/v25/`, `/v26/`,
 *      …) — only their CSS endpoint is safe to hardcode. Fontsource pins
 *      `@latest` and the path encodes the variant directly, so we can
 *      synthesise the URL from the manifest entry without an intermediate
 *      CSS roundtrip.
 *
 * Routing: we use `urlType: 'fontsource-api'` which fetches the family's
 * metadata endpoint (`https://api.fontsource.org/v1/fonts/{id}`) once per
 * (family, weight, italic) tuple at first load. The metadata enumerates
 * every subset the family ships (`latin`, `latin-ext`, `cyrillic`,
 * `vietnamese`, `greek`, …) with their CSS `unicode-range` descriptors,
 * so the loader can register `latin` eagerly and lazy-fetch the others
 * on codepoint encounter via `ensureSubsetForCodepoint`. Without this,
 * Polish (`żółć`) / Vietnamese / Cyrillic would render as `.notdef` tofu
 * because only the latin TTF would ever be fetched.
 *
 * URL shapes:
 *   - Metadata: `https://api.fontsource.org/v1/fonts/{id}` (~2-5 KB JSON).
 *   - Subset binary: `https://cdn.jsdelivr.net/fontsource/fonts/{id}@latest/{subset}-{weight}-{style}.ttf`
 *     - `{id}` is the family slug: lowercased + spaces-to-hyphens
 *       (e.g. "Roboto" → "roboto", "Open Sans" → "open-sans").
 *     - `{subset}` is the Unicode subset label.
 *     - `{weight}` is the numeric weight (100..900).
 *     - `{style}` is `'normal'` or `'italic'`.
 *
 * Trade-off vs the prior Google CSS path: each TTF is ~3–5× larger on the
 * wire than the equivalent WOFF2 (~150 KB vs ~30 KB for typical Latin).
 * HTTP cache amortises the per-font cost to zero from the second visit
 * onward, and we save the ~300 KB bundle delta a brotli/wawoff2 decoder
 * would have cost. The IDB cache stores TTF directly so subsequent
 * sessions skip both fetch AND decode.
 *
 * Italic: read from `FontEntry.italicCapable` (default true). Display /
 * handwriting families that ship upright-only set it false explicitly.
 *
 * LONG-TERM TODO — host font binaries on our own backend. Once that's in
 * place we can drop the fontsource external dependency entirely (the
 * URL-template builder here just points at our own bucket) and serve
 * binaries from a CDN we control for faster cold loads. Migration is a
 * single URL-template change once the backend is up.
 */
import type { FontManifest, FontManifestEntry } from '@repo/renderer';
import type { FontEntry } from './fontList';

/**
 * Convert a display family name into the fontsource package id. Fontsource
 * follows the npm-package convention: lowercase, spaces → hyphens, no
 * punctuation. Matches `@fontsource/{id}` and the jsdelivr `fontsource/fonts/{id}@latest/` path.
 */
function fontsourceId(family: string): string {
  return family.toLowerCase().replace(/\s+/g, '-');
}

function toManifestEntry(font: FontEntry): FontManifestEntry {
  const id = font.id ?? fontsourceId(font.family);
  return {
    family: font.family,
    weights: font.weights,
    // FontEntry.italicCapable defaults to true; only the upright-only display
    // / handwriting families opt out. Lives on FontEntry rather than a
    // module-local Set so adding a new font is a one-place change.
    hasItalic: font.italicCapable !== false,
    variable: false,
    // Fontsource API metadata endpoint — the loader fetches this once per
    // (family, weight, italic) tuple to enumerate every subset the family
    // ships, then registers `latin` eagerly and primes the deferred
    // subset cache for `ensureSubsetForCodepoint` to lazy-fetch
    // `latin-ext` / `cyrillic` / `vietnamese` etc on codepoint encounter.
    urlType: 'fontsource-api',
    urlTemplate: `https://api.fontsource.org/v1/fonts/${id}`,
    // Per-subset binary URL template — substituted with `{subset}` +
    // `{weight}` + `{style}` at fetch time inside the loader.
    subsetUrlTemplate: `https://cdn.jsdelivr.net/fontsource/fonts/${id}@latest/{subset}-{weight}-{style}.ttf`,
    // Coarse upper-bound estimate for telemetry/UI. TTFs are larger than
    // their WOFF2 equivalents by ~3-5× — typical latin subset lands at
    // 80–200 KB.
    approxBytes: 180_000,
  };
}

/**
 * Build a `FontManifest` covering every entry in the app's `FONT_LIST`. The
 * resulting manifest is passed to `createFontLoader` and powers the shared
 * loader used by the font picker and bootstrap pre-scan.
 *
 * Generic name on purpose — the *implementation* currently emits URLs that
 * point at the fontsource CDN (see file header for why), but the long-term
 * TODO swaps that for our own backend. Callers shouldn't have to care
 * which CDN we route through; they just want a manifest from the catalog.
 */
export type FontManifestOverrides = Readonly<
  Partial<Record<string, FontManifestEntry>>
>;

export function buildFontManifest(
  fontList: readonly FontEntry[],
  overrides: FontManifestOverrides = {},
): FontManifest {
  return {
    version: 'fontsource-1',
    entries: fontList.map(
      (font) => overrides[font.family] ?? toManifestEntry(font),
    ),
  };
}
