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
 * mirror, …) and inject it via the loader.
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
