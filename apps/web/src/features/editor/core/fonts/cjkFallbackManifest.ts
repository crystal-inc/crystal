/**
 * System-fallback manifest for CJK scripts (Japanese / Simplified Chinese /
 * Korean). Routes through the fontsource API (same `'fontsource-api'`
 * urlType the picker fonts use) so the loader fetches an UNCOMPRESSED TTF
 * — harfbuzzjs cannot decode WOFF2, which is what Google Fonts CSS2 serves
 * back. Without this we'd register a font binary the worker can't actually
 * shape, and every CJK codepoint would render as tofu after the "successful"
 * load.
 *
 * Each family lazy-loads its CJK subset on first codepoint encounter (via
 * `ensureSystemFallbackForCodepoint`): one ~2.5 MB TTF per family covering
 * the full script (`japanese`, `chinese-simplified`, `korean`). Fontsource
 * also exposes smaller per-block sub-chunks via numeric subset keys, but
 * the named full-script subset is the simplest correctness-first choice
 * for fallback — paid CDNs can override via `setFallbackManifest`.
 *
 * `variable: true` is correct — Noto Sans JP/SC/KR ship from fontsource as
 * variable TTFs with the `wght` axis (100..900). Registration pins the
 * canonical (400, normal) slot and the SDF worker bakes per-weight on
 * demand from the same buffer.
 *
 * Production deployments can override by calling `setFallbackManifest`
 * with their own manifest (e.g. self-hosted mirror, paid font CDN).
 */
import type { FontManifest } from '@repo/renderer';

export const BUILTIN_CJK_FALLBACK_MANIFEST: FontManifest = {
  version: 'cjk-fallback-2',
  entries: [
    {
      family: 'Noto Sans JP',
      weights: [400],
      hasItalic: false,
      variable: true,
      urlType: 'fontsource-api',
      urlTemplate: 'https://api.fontsource.org/v1/fonts/noto-sans-jp',
      subsetUrlTemplate:
        'https://cdn.jsdelivr.net/fontsource/fonts/noto-sans-jp@latest/{subset}-{weight}-{style}.ttf',
      approxBytes: 5_000_000,
    },
    {
      family: 'Noto Sans SC',
      weights: [400],
      hasItalic: false,
      variable: true,
      urlType: 'fontsource-api',
      urlTemplate: 'https://api.fontsource.org/v1/fonts/noto-sans-sc',
      subsetUrlTemplate:
        'https://cdn.jsdelivr.net/fontsource/fonts/noto-sans-sc@latest/{subset}-{weight}-{style}.ttf',
      approxBytes: 10_000_000,
    },
    {
      family: 'Noto Sans KR',
      weights: [400],
      hasItalic: false,
      variable: true,
      urlType: 'fontsource-api',
      urlTemplate: 'https://api.fontsource.org/v1/fonts/noto-sans-kr',
      subsetUrlTemplate:
        'https://cdn.jsdelivr.net/fontsource/fonts/noto-sans-kr@latest/{subset}-{weight}-{style}.ttf',
      approxBytes: 5_000_000,
    },
  ],
};
