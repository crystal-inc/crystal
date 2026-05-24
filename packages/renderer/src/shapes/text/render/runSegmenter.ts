/**
 * Codepoint-aware run segmentation for multi-subset font rendering.
 *
 * Background: Google Fonts ships each family as N separate woff2 binaries,
 * one per Unicode subset (`latin`, `latin-ext`, `cyrillic`, …). Each subset
 * only contains glyphs for the codepoints in its `unicode-range`. Polish
 * `ą` (U+0105) lives in `latin-ext`, not `latin` — so a run of Polish
 * text shaped against the canonical `latin` typeface returns notdef
 * glyphs.
 *
 * To get correct shaping we split a run's text into SEGMENTS where every
 * codepoint in a segment is covered by the same subset typeface. Each
 * segment shapes against its specific typeface, and the atlas keys each
 * glyph by that typeface's hash — no cross-typeface collisions, no
 * eviction-recovery mismatch.
 *
 * The segmenter uses `getCoveringFont(family, weight, italic, codepoint)`
 * — the registry's per-codepoint lookup that prefers the most-specific
 * subset and falls back to the canonical entry when none cover.
 */
import {
  getCoveringFont,
  getCoveringSystemFallback,
  isCodepointCovered,
  type RegisteredFont,
} from '../canvaskit/fontRegistry';
import { providerAliasFor } from './skiaRunShape';

export interface RunSegment {
  /** Substring of the original run text covered by this segment. */
  text: string;
  /** The registry entry that covers every codepoint in this segment. */
  entry: RegisteredFont;
  /** Provider alias the shape pipeline should pass to `TypefaceOverride.alias`. */
  alias: string;
}

/**
 * Callback the segmenter fires for each codepoint that no registered
 * subset covers. The caller should kick off `ensureSubsetForCodepoint`
 * (or whatever lazy-fetch path is wired up) so the next recompute can
 * cover the codepoint with the right typeface.
 *
 * Deduplication is the caller's responsibility — the segmenter walks
 * every codepoint in the run text and fires once per uncovered position.
 */
export type OnUncoveredCodepoint = (
  family: string,
  weight: number,
  italic: boolean,
  codepoint: number,
) => void;

/**
 * Walk codepoints of `text`, look up the covering typeface per codepoint,
 * and group consecutive same-typeface codepoints into segments. Surrogate
 * pairs are stepped as a single codepoint (via the spread iterator).
 *
 * Returns an empty array when:
 *   - `text` is empty, OR
 *   - No registry entry exists for `(family, weight, italic)` at all
 *     (caller falls back to its existing missing-font skip path).
 *
 * When the registry has entries but NONE cover a particular codepoint, the
 * canonical entry is used as a final fallback — the glyph renders as
 * notdef (tofu) but at least the rest of the segment paints correctly,
 * and the bookkeeping doesn't break.
 */
export function segmentRunBySubset(
  text: string,
  family: string,
  weight: number,
  italic: boolean,
  onUncovered?: OnUncoveredCodepoint,
): RunSegment[] {
  if (text.length === 0) return [];

  const segments: RunSegment[] = [];
  let current: RunSegment | null = null;

  // Iterate codepoints (not UTF-16 code units) so surrogate pairs count
  // as one. Each step yields one Unicode scalar in the form of its string
  // representation (`'A'`, `'😀'`).
  for (const char of text) {
    const codepoint = char.codePointAt(0);
    if (codepoint === undefined) continue;
    let entry = getCoveringFont(family, weight, italic, codepoint);
    if (!entry) {
      // No entry at all for the family. Bail with whatever segments we've
      // built so far so the caller's missing-font path still triggers.
      return segments;
    }
    // When the picked font doesn't cover the codepoint (segmenter returned
    // its canonical fallback because no subset matched), check the global
    // system-fallback chain — Noto Sans JP / SC / KR cover CJK; Noto Arabic
    // / Hebrew cover RTL scripts. The fallback typeface gets its own atlas
    // entries via its own buffer hash, so atlas-keying stays correct.
    const inPickedFontCoverage = isCodepointCovered(family, weight, italic, codepoint);
    if (!inPickedFontCoverage) {
      const fallback = getCoveringSystemFallback(codepoint);
      if (fallback) {
        entry = fallback;
      } else if (onUncovered) {
        // Neither the picked font nor any registered system fallback covers
        // this codepoint. Trigger lazy-fetch — atlas service decides
        // whether to ask the loader for a per-font subset (Cyrillic-on-
        // Inter style) or to kick off a system-fallback fetch (CJK fonts).
        onUncovered(family, weight, italic, codepoint);
      }
    }
    if (current && current.entry === entry) {
      // Same typeface as previous codepoint — extend the current segment.
      current.text += char;
    } else {
      // Start a new segment.
      current = { text: char, entry, alias: providerAliasFor(entry) };
      segments.push(current);
    }
  }

  return segments;
}

