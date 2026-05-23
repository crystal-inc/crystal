const segmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

/**
 * Returns the code-unit offsets where each grapheme starts in `text`.
 * Uses `Intl.Segmenter` when available (all modern browsers since 2021,
 * Firefox 125+). Falls back to one-boundary-per-code-unit otherwise.
 *
 * For `"a😀b"` returns `[0, 1, 3]` — 😀 is one grapheme spanning code units
 * 1..2 (surrogate pair).
 */
export function graphemeBoundaries(text: string): number[] {
  if (text.length === 0) return [];
  if (segmenter === null) {
    return Array.from({ length: text.length }, (_, i) => i);
  }
  const out: number[] = [];
  for (const seg of segmenter.segment(text)) {
    out.push(seg.index);
  }
  return out;
}
