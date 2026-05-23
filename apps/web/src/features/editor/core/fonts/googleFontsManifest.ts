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
 * Variable-font detection: families with multiple weights are treated as
 * variable. The CSS2 URL uses range syntax (`wght@100..900`) which returns
 * ONE @font-face with the full variable axis — a single fetch covers every
 * numeric weight the family supports. Families with a single weight (Bebas
 * Neue, Pacifico, …) use static fetch (`wght@{weight}`).
 *
 * Italic: heuristic — multi-weight families default to `hasItalic: true`,
 * single-weight display/handwriting families default to `hasItalic: false`.
 * False positives cost one extra failed CSS fetch (the loader marks the slot
 * 'failed' and falls back to upright on the next render); false negatives
 * silently skip italic rendering. Both are recoverable without breaking
 * upright text.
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
  const isVariable = font.weights.length > 1;
  const familyEncoded = font.family.replace(/ /g, '+');
  // Variable families: range syntax `wght@100..900` returns one @font-face
  // with the variable axis. Static families: a literal weight placeholder
  // the loader substitutes per fetch.
  const wghtSegment = isVariable
    ? `${Math.min(...font.weights)}..${Math.max(...font.weights)}`
    : '{weight}';
  return {
    family: font.family,
    weights: font.weights,
    hasItalic: !ITALIC_OPTIONAL_FAMILIES.has(font.family),
    variable: isVariable,
    urlType: 'css-then-binary',
    urlTemplate: `https://fonts.googleapis.com/css2?family=${familyEncoded}:ital,wght@{ital},${wghtSegment}&display=swap`,
    // Rough sizing for telemetry/UI — variable woff2s are typically 100–300KB,
    // static single-weight woff2s 20–80KB. Numbers are coarse but useful
    // enough for "is this big?" UX heuristics.
    approxBytes: isVariable ? 200_000 : 50_000,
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
