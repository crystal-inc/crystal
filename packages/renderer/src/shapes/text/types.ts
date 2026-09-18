export type WritingMode = 'horizontal-tb'; // future: | 'vertical-rl' | 'vertical-lr'
export type Direction = 'ltr'; // future: | 'rtl' | 'auto'

// Value unions mirror the engine schema marks. Defined here so the layout
// pipeline doesn't have to import the PM schema module just for the type
// definitions — the schema module re-exports the same shapes.
export type LineHeightValue =
  | { unit: 'auto' }
  | { unit: 'px'; value: number }
  | { unit: 'percent'; value: number };

export type LetterSpacingValue =
  | { unit: 'px'; value: number }
  | { unit: 'percent'; value: number };

export type AutoResizeMode =
  | 'fixed'
  | 'auto-height'
  | 'auto-width'
  | 'auto-both';
export type VerticalAlign = 'top' | 'middle' | 'bottom';
export type TextTruncation = 'none' | 'ending';
export type TextAlign = 'left' | 'center' | 'right' | 'justify';
export type TextCase = 'none' | 'upper' | 'lower' | 'title' | 'small-caps';
export type TextDecoration =
  | 'none'
  | 'underline'
  | 'strike'
  | 'underline-strike';
export type FontStyle = 'normal' | 'italic';

/**
 * Per-glyph-run rendering parameters. One run is a contiguous slice of text
 * within a single line whose marks are identical — the layout pipeline produces
 * runs ready for rendering.
 */
export interface LayoutRun {
  text: string;
  fontSize: number;
  fontFamily: string;
  fontWeight: number;
  fontStyle: FontStyle;
  color: string;
  /** Resolved tracking in px (after unit conversion). */
  letterSpacing: number;
  textDecoration: TextDecoration;
  textCase: TextCase;
  /** Read-only stub fields for future decoration sub-mark rendering. */
  textDecorationStyle: 'solid' | 'wavy' | 'dotted' | 'dashed' | null;
  textDecorationOffset: number | null;
  textDecorationThickness: number | null;
  textDecorationColor: string | null;
  textDecorationSkipInk: boolean | null;
  /** Read-only — renderer does not currently surface a click affordance. */
  hyperlink: { type: 'url' | 'node'; value: string } | null;
  /**
   * ProseMirror document position where this run's text begins (inclusive).
   *
   * `pm*` positions are in the SOURCE document's code unit space — they
   * correspond to `sourceText` (pre-textCase), NOT the transformed `text`
   * that gets painted. Used by the editor caret/selection mapper to translate
   * between layout geometry and PM positions.
   */
  pmStart: number;
  /**
   * ProseMirror document position where this run's text ends (exclusive).
   *
   * Same coordinate space as `pmStart` — SOURCE code units, not transformed.
   * For contiguous runs that weren't sliced by the wrap pass:
   * `pmEnd - pmStart === sourceText.length`.
   *
   * For length-changing textCase transforms (e.g. 'ß' → 'SS': `sourceText`
   * length = 1, `text` length = 2), `text.length` differs from
   * `pmEnd - pmStart`. Use `graphemeToSourceCodeUnit` to map glyph
   * positions back into the source PM range.
   */
  pmEnd: number;
  /**
   * Resolved run origin relative to the visual line origin. Canonical
   * render-core snapshots set this from SkParagraph placement so alignment,
   * inter-run gaps and glyph bearings are not reconstructed from tight widths.
   * In-thread layouts may omit it and retain contiguous-flow behavior.
   */
  inlineOffset?: number;
  /**
   * Measured advance size in the inline axis (px), including letter-spacing
   * between glyphs but NOT including any justify-slack the line distributes
   * at render time.
   */
  inlineSize: number;
  /** Resolved line-height in px (after unit/auto conversion) — block-axis size. */
  blockSize: number;
  glyphAdvances: readonly number[];
  graphemeToCodeUnit: readonly number[];
  sourceText: string;
  graphemeToSourceCodeUnit: readonly number[];
  direction: Direction;
}

/**
 * A laid-out line ready for emission. The inline offset of each run is computed
 * at emit time from `line.runs[].inlineSize` + per-line padding (paragraphIndent,
 * listIndent, justifySlack, alignment offset). `blockStart` is absolute within
 * the laid-out doc.
 */
export interface LayoutLine {
  runs: LayoutRun[];
  baseline: number;
  paragraphIndex: number;
  /** First line of the paragraph this line belongs to? */
  isFirstLineOfParagraph: boolean;
  /** Last line of the paragraph this line belongs to? */
  isLastLineOfParagraph: boolean;
  /** Bullet/number prefix for list lines (only on the first line of a list item). */
  listPrefix: { glyph: string; indent: number } | null;
  /** Horizontal indent applied to first line of paragraph. */
  paragraphIndent: number;
  /** Extra indent from list nesting (already reflected in listPrefix.indent for prefixed lines). */
  listIndent: number;
  /** Paragraph-level alignment ('left' | 'center' | 'right' | 'justify'). */
  textAlign: TextAlign;
  /** Extra px to distribute across the line when textAlign='justify' AND this isn't the last line. */
  justifySlack: number;
  /** Gap added ABOVE this line — paragraphSpacing or listSpacing from the surrounding block. */
  spacingAbove: number;
  /** True when this line was sliced + ellipsized by truncation. */
  isTruncated: boolean;
  /**
   * ProseMirror document position of the first glyph on this line (inclusive).
   * In SOURCE code units (mirrors `LayoutRun.pmStart`). For empty lines,
   * equals `pmEnd` — the position inside the empty paragraph where a caret
   * would sit.
   */
  pmStart: number;
  /**
   * ProseMirror document position just past the last glyph on this line
   * (exclusive). In SOURCE code units (mirrors `LayoutRun.pmEnd`).
   * For empty lines, equals `pmStart`.
   */
  pmEnd: number;
  /** Absolute block-axis offset within the doc, computed after spacing + vertical-align pass. */
  blockStart: number;
  /** Sum of run inline sizes (no justify-slack baked in). */
  inlineSize: number;
  /** Max run block size — line-box block size. */
  blockSize: number;
  direction: Direction;
}

export interface LayoutResult {
  lines: LayoutLine[];
  /** True if any line was truncated or sliced. */
  truncated: boolean;
  writingMode: WritingMode;
  /** Inline-axis bound of the laid-out content. */
  inlineSize: number;
  /** Block-axis bound of the laid-out content. */
  blockSize: number;
}

/**
 * Inputs to the layout pipeline, derived from the scene-graph TextComponent
 * and the node transform.
 */
export interface LayoutOptions {
  /** Transform box width. Used for wrap + alignment in fixed/auto-height modes. */
  boxWidth: number;
  /** Transform box height. Used for fit-truncation + vertical-align in fixed mode. */
  boxHeight: number;
  autoResize: AutoResizeMode;
  verticalAlign: VerticalAlign;
  textTruncation: TextTruncation;
  maxLines: number | null;
  /**
   * Typing style for a completely empty active document. Empty ProseMirror
   * paragraphs cannot carry run marks, so their line box needs this explicit
   * source until the first character materializes those marks in the doc.
   */
  emptyDocumentStyle?: {
    readonly fontSize: number;
    readonly lineHeight: LineHeightValue;
  };
  /** Base font size used by 'rem'/'em' resolution — currently unused, reserved. */
  baseFontSize?: number;
}
