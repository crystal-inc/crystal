/**
 * System-fallback manifest for CJK scripts (Japanese / Simplified Chinese /
 * Korean). Routes through Google Fonts CSS API (same `'css-then-binary'`
 * urlType the picker fonts use), but registered as INVISIBLE fallbacks —
 * never surfaced in the FontPicker. When the user types Japanese into a
 * text node whose font (e.g. Inter) doesn't cover CJK codepoints, the
 * renderer's `getCoveringSystemFallback` chain returns the matching Noto
 * face and shapes the segment against it.
 *
 * Each family lazy-loads ONE subset chunk per fetched codepoint via the
 * loader's `ensureSystemFallbackForCodepoint`. Google chunks Noto CJK
 * into ~100 unicode-range subsets per family — typing one Japanese
 * character fetches ~50-200KB, not the full 5-10MB family.
 *
 * Production deployments can override by calling `setFallbackManifest`
 * with their own manifest (e.g. self-hosted mirror, paid font CDN).
 */
import type { FontManifest } from '@repo/renderer';

export const BUILTIN_CJK_FALLBACK_MANIFEST: FontManifest = {
  version: 'cjk-fallback-1',
  entries: [
    {
      family: 'Noto Sans JP',
      weights: [400],
      hasItalic: false,
      variable: true,
      urlType: 'css-then-binary',
      urlTemplate:
        'https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@{weight}&display=swap',
      approxBytes: 5_000_000,
    },
    {
      family: 'Noto Sans SC',
      weights: [400],
      hasItalic: false,
      variable: true,
      urlType: 'css-then-binary',
      urlTemplate:
        'https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@{weight}&display=swap',
      approxBytes: 10_000_000,
    },
    {
      family: 'Noto Sans KR',
      weights: [400],
      hasItalic: false,
      variable: true,
      urlType: 'css-then-binary',
      urlTemplate:
        'https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@{weight}&display=swap',
      approxBytes: 5_000_000,
    },
  ],
};
