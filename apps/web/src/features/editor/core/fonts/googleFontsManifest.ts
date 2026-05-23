/**
 * Convert the app's `FONT_LIST` (designer-visible catalog) into a
 * `FontManifest` the renderer's lazy `FontLoader` can consume.
 *
 * Every entry routes through the Google Fonts CSS2 API (`fonts.googleapis.com/css2?…`)
 * with `urlType: 'css-then-binary'` — the loader fetches the CSS, regex-extracts
 * the first `src: url(...)`, then fetches THAT binary URL and registers it with
 * Skia + the browser FontFace API. Two reasons we go through the CSS endpoint
 * rather than hardcoding gstatic URLs:
 *
 *   1. Google rotates binary URLs across font versions (`/v25/`, `/v26/`, …).
 *      The CSS endpoint is the only URL that's safe to hardcode for years.
 *   2. The CSS response sees a real browser User-Agent and returns woff2
 *      automatically — no manual format negotiation needed.
 *
 * URL shape: ALWAYS per-weight (`wght@{ital},{weight}`), never the variable
 * range syntax (`wght@…..…`). Two reasons:
 *
 *   - Range syntax CORS-fails for static-only families (Lato, PT Serif,
 *     Ubuntu, …) — Google Fonts only honors range syntax on truly variable
 *     families, and the error response lacks CORS headers.
 *   - For variable families, requesting a single weight via CSS2 STILL
 *     returns the full variable-axis @font-face. So `wght@400` on Inter
 *     gives us the same variable binary the range syntax would; the browser
 *     can render any weight 100–900 from it.
 *
 * Variable flag: every entry is `variable: false`. The loader's variable
 * codepath assumed one binary covers all weights — true for variable Google
 * Fonts on a SINGLE fetch but the manifest can't safely distinguish variable
 * from static without a curated list (which goes stale). False is the safe
 * default: each (weight, italic) slot fetches independently. For variable
 * families this means the SAME variable binary URL gets re-requested per
 * weight, but the browser HTTP cache makes the second+ fetch a disk hit.
 *
 * Italic: heuristic — single-weight display/handwriting families default to
 * `hasItalic: false` (most Google display fonts ship upright-only); everything
 * else defaults to `hasItalic: true`. Misses cost one failed CSS fetch (the
 * loader marks the slot 'failed' so it doesn't retry); the upright face still
 * renders correctly via `getNearestRegistered`'s slant fallback.
 */
import type { FontManifest, FontManifestEntry } from '@repo/renderer';
import type { FontEntry } from './fontList';

const ITALIC_OPTIONAL_FAMILIES = new Set<string>([
  // Display + handwriting families that ship upright-only on Google Fonts.
  // Anything not in this set is assumed to have italic (the common case).
  'Bebas Neue',
  'Anton',
  'Righteous',
  'Abril Fatface',
  'Lobster',
  'Permanent Marker',
  'Pacifico',
  'Satisfy',
  'Great Vibes',
]);

function googleFontEntry(font: FontEntry): FontManifestEntry {
  const familyEncoded = font.family.replace(/ /g, '+');
  return {
    family: font.family,
    weights: font.weights,
    hasItalic: !ITALIC_OPTIONAL_FAMILIES.has(font.family),
    variable: false,
    urlType: 'css-then-binary',
    urlTemplate: `https://fonts.googleapis.com/css2?family=${familyEncoded}:ital,wght@{ital},{weight}&display=swap`,
    // Rough sizing for telemetry/UI — coarse upper-bound estimate; variable
    // Google Fonts woff2s are typically 100–300KB and the same URL gets
    // shared across weights via browser HTTP cache.
    approxBytes: 150_000,
  };
}

/**
 * Build a `FontManifest` covering every entry in the app's `FONT_LIST`. The
 * resulting manifest is passed to `createFontLoader` and powers the shared
 * loader the FontPicker / TextShape / bootstrap pre-scan all share.
 */
export function buildGoogleFontsManifest(fontList: readonly FontEntry[]): FontManifest {
  return {
    version: 'google-1',
    entries: fontList.map(googleFontEntry),
  };
}
