import type { Paragraph as SkiaParagraphInstance } from 'canvaskit-wasm';

/**
 * One contiguous glyph run within a Skia-laid-out line. Carries the raw glyph
 * IDs + per-glyph advances + cluster indices that the dynamic atlas + GPU
 * uploader downstream consume. The mapping back to the engine-side
 * `LayoutRun`/`LayoutLine` is owned by the consuming TextShape (Task 9) — we
 * deliberately keep this shape Skia-native here so the adapter has a single
 * concern.
 */
export interface SkiaGlyphRun {
  /** Source text slice for this run (post-shaping, pre-textCase if any). */
  text: string;
  /**
   * Glyph IDs from Skia ParagraphBuilder. One ID per glyph (NOT per code unit
   * — clusters may map many code units to one glyph, e.g. ligatures / combined
   * marks).
   */
  glyphIds: readonly number[];
  /** Per-glyph x advance in px. Same length as `glyphIds`. */
  advancesX: readonly number[];
  /** Per-glyph baseline-relative y position (typically 0 for horizontal-tb). */
  advancesY: readonly number[];
  /**
   * Per-glyph cluster start (code-unit index into `text`, UTF-16). Same length
   * as `glyphIds`. For a 1:1 run this is `[0, 1, 2, …]`; for a ligature a
   * single glyph carries the source-cluster start of the whole grapheme.
   */
  clusters: readonly number[];
  /** Resolved font family used to shape this run (post Skia font fallback). */
  fontFamily: string;
  /** Resolved font size in px. */
  fontSize: number;
  /** Resolved font weight (400, 700, …). */
  fontWeight: number;
  /** Italic? */
  italic: boolean;
  /** Foreground color (CSS string the caller passed in via TextStyle). */
  color: string;
  /** PM source position of run start (inclusive). */
  pmStart: number;
  /** PM source position of run end (exclusive). */
  pmEnd: number;
  /** Inline-axis advance in px (sum of x advances for this run). */
  inlineSize: number;
}

export interface SkiaLine {
  runs: readonly SkiaGlyphRun[];
  /** Baseline y from line top in px. */
  baseline: number;
  /** Line block-axis size in px (line height). */
  blockSize: number;
  /** Inline-axis size in px (sum of run sizes). */
  inlineSize: number;
  /** Block-axis offset of line top from doc top. */
  blockStart: number;
  /** First line of its paragraph? */
  isFirstLineOfParagraph: boolean;
  /** Last line of its paragraph? */
  isLastLineOfParagraph: boolean;
  /** PM source position range — inclusive start, exclusive end. */
  pmStart: number;
  pmEnd: number;
}

export interface SkiaParagraph {
  lines: readonly SkiaLine[];
  /** Total doc inline bound (max line width). */
  inlineSize: number;
  /** Total doc block bound (sum of line heights). */
  blockSize: number;
  /** True if Skia truncated content (e.g. maxLines exceeded). */
  truncated: boolean;
  /**
   * Underlying Skia paragraph instance — kept for re-layout on size change.
   * The CALLER OWNS the lifetime: must `paragraph.delete()` when done so the
   * embind handle does not leak.
   */
  paragraph: SkiaParagraphInstance;
}
