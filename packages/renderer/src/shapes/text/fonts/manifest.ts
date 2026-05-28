/**
 * Font manifest — the metadata-only catalog that drives both the family
 * picker UI (populates instantly without fetching binaries) and the lazy
 * loader (knows where to GET the binary on first use).
 *
 * Research established (PR #24 follow-up) that mature design tools ship a
 * thin manifest at app boot and fetch binaries lazily on first reference,
 * rather than bundling or eagerly downloading every font. The manifest is
 * sized to fit ~700 families in <200KB compressed JSON — minimal field set,
 * no descriptions / categories / preview SVGs that would bloat the boot
 * payload.
 *
 * The renderer doesn't own the catalog — production hosts compose their own
 * manifest (Google Fonts subset, host-specific brand library, on-prem
 * mirror, …) and inject it via the loader. `BUILTIN_SAMPLE_MANIFEST` is a
 * test-only fixture (`fontLoader.test.ts` exercises the lazy-fetch path
 * against it); it's no longer re-exported from the renderer barrel so
 * production code can't accidentally take a dependency on it.
 */

/**
 * Public metadata about a font family. Lives in the boot-time manifest and
 * drives both the picker UI (populates instantly without fetching binaries)
 * and the lazy fetcher (knows where to GET the binary on first use).
 *
 * Sized to fit ~700 families in &lt;200KB compressed JSON — minimal field set,
 * no descriptions / categories / preview SVGs that would bloat the boot
 * payload.
 */
export interface FontManifestEntry {
  /** CSS font-family name (canonical). */
  family: string;
  /** Available weights for this family (100, 200, ..., 900). */
  weights: readonly number[];
  /** True if italic style exists. */
  hasItalic: boolean;
  /** True if a variable-font binary covers all weights at once. */
  variable: boolean;
  /** URL template for the binary. `{weight}` + `{style}` substituted. */
  urlTemplate: string;
  /**
   * How to interpret `urlTemplate`:
   *
   *   - `'binary'` (default) — the URL points DIRECTLY at the woff2/ttf file.
   *     The loader fetches it and registers the bytes.
   *
   *   - `'css-then-binary'` — the URL points at a CSS file (e.g. Google
   *     Fonts CSS API: `https://fonts.googleapis.com/css2?family=…`).
   *     The loader fetches the CSS, regex-extracts the FIRST `src: url(…)`
   *     match, then fetches THAT URL. This is what we use to lazy-fetch
   *     Google Fonts whose binary URLs include version hashes Google
   *     rotates — the CSS endpoint is the only stable URL.
   *
   *   - `'fontsource-api'` — the URL points at the fontsource metadata
   *     endpoint (`https://api.fontsource.org/v1/fonts/{id}`). The loader
   *     fetches JSON, reads `subsets` + `unicodeRange` to enumerate every
   *     subset the family ships, and substitutes `{subset}` + `{weight}` +
   *     `{style}` in `subsetUrlTemplate` to derive each subset's binary
   *     URL. This unlocks Polish (latin-ext), Cyrillic, Vietnamese, etc.
   *     for fonts hosted on the fontsource CDN — without it, only the
   *     hardcoded canonical subset (latin) is fetched and any non-latin
   *     codepoint renders as .notdef tofu. Requires `subsetUrlTemplate`.
   */
  urlType?: 'binary' | 'css-then-binary' | 'fontsource-api';
  /**
   * URL template for fontsource subset binaries. Required when
   * `urlType === 'fontsource-api'`. Substitutes `{subset}` (e.g. `'latin'`,
   * `'latin-ext'`), `{weight}` (numeric), `{style}` (`'normal'`/`'italic'`).
   *
   * Example: `https://cdn.jsdelivr.net/fontsource/fonts/{id}@latest/{subset}-{weight}-{style}.ttf`
   * (with `{id}` pre-baked into the template by the manifest builder, so
   * the loader only substitutes the per-fetch tokens).
   */
  subsetUrlTemplate?: string;
  /** Approx file size in bytes — used by the loader for telemetry/UI. */
  approxBytes: number;
}

export interface FontManifest {
  version: string;
  entries: readonly FontManifestEntry[];
}

/**
 * A small built-in sample manifest. Used by the dev demo and for ad-hoc
 * tests so the lazy-loader pipeline can be exercised end-to-end without a
 * production host wiring a real Google Fonts subset. Each entry's
 * `urlTemplate` points at a well-known CDN path — the actual production
 * host is free to swap in its own URLs (CDN mirror, on-prem, paid subset).
 *
 * Coverage:
 *   - Inter — variable, full 100–900 weight range, italic. Exercises the
 *     variable-font registration path (single URL covers every weight).
 *   - Roboto — variable, 100–900, no italic. Variable without italic.
 *   - JetBrains Mono — variable, 100–800, no italic. Truncated weight
 *     range (no 900) — covers CSS Fonts L4 weight-walk fallback.
 *   - Georgia — STATIC, 400 + 700 + italic. Exercises the per-weight,
 *     per-style fetch path (4 binaries: 400, 400-italic, 700, 700-italic).
 *     The URL points at the RFC 6761 `.invalid` TLD because no public CDN
 *     serves Georgia (system font) — production hosts MUST swap the
 *     template before relying on this family. Default fetcher attempts
 *     against `.invalid` fail loudly at the DNS layer rather than silently
 *     handing 404 HTML to the font parser.
 *   - Source Sans 3 — variable, 200–900. Truncated weight range from the
 *     bottom (no 100).
 */
export const BUILTIN_SAMPLE_MANIFEST: FontManifest = {
  version: '1',
  entries: [
    {
      family: 'Inter',
      weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
      hasItalic: true,
      variable: true,
      // Google Fonts CSS API resolves to the actual variable font binary;
      // for the manifest we point at the gstatic CDN's variable WOFF2 file.
      // Production hosts substitute their own mirror.
      urlTemplate:
        'https://fonts.gstatic.com/s/inter/v13/UcC73FwrK3iLTeHuS_fvQtMwCp50KnMa1ZL7.woff2',
      approxBytes: 280_000,
    },
    {
      family: 'Roboto',
      weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
      hasItalic: false,
      variable: true,
      urlTemplate:
        'https://fonts.gstatic.com/s/roboto/v32/KFOlCnqEu92Fr1MmEU9fBBc4AMP6lQ.woff2',
      approxBytes: 250_000,
    },
    {
      family: 'JetBrains Mono',
      weights: [100, 200, 300, 400, 500, 600, 700, 800],
      hasItalic: false,
      variable: true,
      urlTemplate:
        'https://fonts.gstatic.com/s/jetbrainsmono/v18/tDbY2o-flEEny0FZhsfKu5WU4zr3E_BX0PnT8RD8yK0Q.woff2',
      approxBytes: 220_000,
    },
    {
      family: 'Georgia',
      weights: [400, 700],
      hasItalic: true,
      variable: false,
      // Static font — `{weight}` and `{style}` substituted at fetch time.
      // `style` resolves to either `'italic'` or `'normal'`.
      urlTemplate: 'https://fonts.example.invalid/georgia/{weight}-{style}.woff2',
      approxBytes: 90_000,
    },
    {
      family: 'Source Sans 3',
      weights: [200, 300, 400, 500, 600, 700, 800, 900],
      hasItalic: false,
      variable: true,
      urlTemplate:
        'https://fonts.gstatic.com/s/sourcesans3/v15/nwpBtKy2OAdR1K-IwhWudF-R9QMylBJAV3Bo8Ky462U.woff2',
      approxBytes: 240_000,
    },
  ],
};
