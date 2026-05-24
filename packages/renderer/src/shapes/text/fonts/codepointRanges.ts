/**
 * Hardcoded Unicode range tables for script classification. Used by the
 * renderer's run segmenter to decide which system-fallback font family to
 * fetch when the user's picked font doesn't cover a codepoint.
 *
 * Matches Figma's "invisible fallback" strategy: the user keeps picking
 * `Inter`, but Japanese characters get rendered with Noto Sans JP under
 * the hood. The picker doesn't show the fallback families — they live
 * outside `FONT_LIST` and only get fetched when a covering codepoint
 * appears in the document.
 *
 * Range source: Unicode 15.1 blocks (https://www.unicode.org/Public/15.1.0/ucd/Blocks.txt).
 * Only blocks relevant for system fallback are listed — basic Latin and
 * Latin Extended are handled by the per-font subset pipeline, not here.
 */

/** Hiragana + Katakana + Katakana Phonetic Extensions + CJK Punctuation. */
const JP_KANA_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x3000, 0x303f], // CJK Symbols and Punctuation (used in JP/KR/SC)
  [0x3040, 0x309f], // Hiragana
  [0x30a0, 0x30ff], // Katakana
  [0x31f0, 0x31ff], // Katakana Phonetic Extensions
  [0xff00, 0xffef], // Halfwidth and Fullwidth Forms
];

/** Hangul Jamo + Hangul Syllables (Korean). */
const KR_HANGUL_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x1100, 0x11ff], // Hangul Jamo
  [0x3130, 0x318f], // Hangul Compatibility Jamo
  [0xa960, 0xa97f], // Hangul Jamo Extended-A
  [0xac00, 0xd7af], // Hangul Syllables
  [0xd7b0, 0xd7ff], // Hangul Jamo Extended-B
];

/** CJK Unified Ideographs (shared between SC/TC/JP Han variants). */
const CJK_HAN_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x3400, 0x4dbf], // CJK Unified Ideographs Extension A
  [0x4e00, 0x9fff], // CJK Unified Ideographs (core)
  [0xf900, 0xfaff], // CJK Compatibility Ideographs
  [0x20000, 0x2a6df], // CJK Unified Ideographs Extension B
  [0x2a700, 0x2b73f], // Extension C
  [0x2b740, 0x2b81f], // Extension D
  [0x2b820, 0x2ceaf], // Extension E
  [0x2ceb0, 0x2ebef], // Extension F
];

function inRanges(
  ranges: ReadonlyArray<readonly [number, number]>,
  codepoint: number,
): boolean {
  for (const [start, end] of ranges) {
    if (codepoint >= start && codepoint <= end) return true;
  }
  return false;
}

/**
 * Classify a codepoint for system-fallback routing. Returns one of:
 *   - `'jp'`  — kana / Hiragana / Katakana → Noto Sans JP
 *   - `'kr'`  — Hangul → Noto Sans KR
 *   - `'cjk'` — Han ideographs (CJK Unified) → Noto Sans SC by default,
 *               because SC has the broadest Han coverage of the three
 *               (Han unification means JP/SC/TC variants visually differ
 *               but cover overlapping codepoints; SC is the safe default
 *               when we can't tell language context).
 *   - `null`  — codepoint doesn't need CJK fallback (Latin / Cyrillic /
 *               Greek / Vietnamese / etc. routed via per-font subset
 *               pipeline, not system fallback).
 *
 * Ordering matters: kana-specific ranges win over Han so 'あ' routes to
 * JP fallback even though it's in the broader CJK punctuation block.
 */
export type CjkScript = 'jp' | 'kr' | 'cjk';

export function classifyCodepointForCjkFallback(codepoint: number): CjkScript | null {
  if (inRanges(KR_HANGUL_RANGES, codepoint)) return 'kr';
  if (inRanges(JP_KANA_RANGES, codepoint)) return 'jp';
  if (inRanges(CJK_HAN_RANGES, codepoint)) return 'cjk';
  return null;
}
