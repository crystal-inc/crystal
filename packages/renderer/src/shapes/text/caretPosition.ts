import type { LayoutLine, LayoutResult, LayoutRun } from './types';
import { APPROXIMATE_LINE_HEIGHT_RATIO, DEFAULT_FONT_SIZE } from './measure';
import { lineStartX } from './layout';
import { graphemeBoundaries } from './graphemeBoundaries';
import { rgbaToCss, type Fill } from '@repo/paint';

const DEFAULT_COLOR = '#000000';

/**
 * Structural subset of a ProseMirror {@link Mark}. Keeps this module free of
 * a direct `prosemirror-model` dependency — the renderer talks to PM through
 * `y-prosemirror`'s round-trip APIs and shouldn't grow another root-level
 * import for a two-field lookup.
 */
export interface CaretMarkLike {
  type: { name: string };
  attrs: Readonly<Record<string, unknown>>;
}

/**
 * Where to draw the caret for a given ProseMirror document position. All
 * coordinates are node-local (within the text node's transform box), in
 * logical-axis terms — the caller composes the writing-mode → physical
 * rotation on top.
 */
export interface CaretPosition {
  /** Index into {@link LayoutResult.lines}. */
  line: number;
  /** Inline-axis offset within the line's content box (logical). */
  inlineStart: number;
  /** Block-axis offset of the line top (logical, node-local). */
  blockStart: number;
  /** Block-axis size of the caret. */
  blockSize: number;
  /** fontSize resolved at caret position (informational). */
  fontSize: number;
  /** CSS color string sampled from adjacent run or storedMarks. */
  color: string;
}

export interface MapPMPosToLayoutOptions {
  pmPos: number;
  layout: LayoutResult;
  containerInlineSize: number;
  storedMarks: readonly CaretMarkLike[] | null;
}

/**
 * Map a ProseMirror document position to a caret rectangle within a laid-out
 * text document. Pure — does not read or mutate the layout, doc, or any
 * external state.
 *
 * Within a run, the inline offset is derived from per-glyph advances via
 * `glyphAdvances` indexed through `graphemeToSourceCodeUnit`, so proportional
 * fonts give precise positions ('W' vs 'i' get different x).
 */
export function mapPMPosToLayout(opts: MapPMPosToLayoutOptions): CaretPosition {
  const { pmPos, layout, containerInlineSize, storedMarks } = opts;

  if (layout.lines.length === 0) {
    return emptyDocFallback(storedMarks);
  }

  const lineIndex = findLineForPos(pmPos, layout.lines);
  const line = layout.lines[lineIndex]!;
  const lineStart = lineStartX(line, containerInlineSize);

  if (line.runs.length === 0) {
    // Empty paragraph (or empty line). The line itself carries no font/color
    // information, so the caret reflects whatever marks the editor would
    // apply to the next typed character — that's `storedMarks` from the PM
    // state. Same sampling shape as `emptyDocFallback`.
    const fontSizeFromMarks = readFontSizeFromMarks(storedMarks);
    const fontSize = fontSizeFromMarks ?? DEFAULT_FONT_SIZE;
    const color = readFillColorFromMarks(storedMarks) ?? DEFAULT_COLOR;
    // When storedMarks override the font size, the layout's measured
    // `line.blockSize` (derived from the paragraph's default font) no longer
    // reflects the caret's actual height. Synthesize from the mark instead so
    // the caret rectangle matches what the next typed character will produce.
    const blockSize =
      fontSizeFromMarks !== null
        ? fontSize * APPROXIMATE_LINE_HEIGHT_RATIO
        : line.blockSize;
    return {
      line: lineIndex,
      inlineStart: lineStart,
      blockStart: line.blockStart,
      blockSize,
      fontSize,
      color,
    };
  }

  const { runIndex, runOffset, run } = locateInRuns(line.runs, pmPos);
  const runStart = inlineOffsetOfRun(line.runs, runIndex);

  const xWithinRun = inlineOffsetForRunOffset(run, runOffset);

  return {
    line: lineIndex,
    inlineStart: lineStart + runStart + xWithinRun,
    blockStart: line.blockStart,
    blockSize: line.blockSize,
    fontSize: run.fontSize,
    color: run.color,
  };
}

function emptyDocFallback(
  storedMarks: readonly CaretMarkLike[] | null,
): CaretPosition {
  const fontSize = readFontSizeFromMarks(storedMarks) ?? DEFAULT_FONT_SIZE;
  const color = readFillColorFromMarks(storedMarks) ?? DEFAULT_COLOR;
  return {
    line: 0,
    inlineStart: 0,
    blockStart: 0,
    blockSize: fontSize * APPROXIMATE_LINE_HEIGHT_RATIO,
    fontSize,
    color,
  };
}

function readFontSizeFromMarks(
  marks: readonly CaretMarkLike[] | null,
): number | null {
  if (!marks) return null;
  for (const mark of marks) {
    if (mark.type.name === 'fontSize') {
      const value = (mark.attrs as { value?: unknown }).value;
      if (typeof value === 'number') return value;
    }
  }
  return null;
}

function readFillColorFromMarks(
  marks: readonly CaretMarkLike[] | null,
): string | null {
  if (!marks) return null;
  for (const mark of marks) {
    if (mark.type.name === 'fills') {
      const value = (mark.attrs as { value?: unknown }).value;
      if (!Array.isArray(value)) return null;
      const fill = [...(value as Fill[])]
        .reverse()
        .find((fill) => fill.visible && fill.paint.type === 'solid');
      return fill?.paint.type === 'solid'
        ? rgbaToCss({
            ...fill.paint.color,
            a: fill.paint.color.a * fill.opacity,
          })
        : null;
    }
  }
  return null;
}

/**
 * Pick the line that owns `pmPos`. Returns the largest index `i` such that
 * `lines[i].pmStart <= pmPos`, clamped to `[0, lines.length - 1]`. Lines are
 * sorted by `pmStart`, so this is `O(log n)` via binary search — important
 * for large documents where this runs on every frame.
 *
 * Leading-position rule: at a boundary `pmPos === lines[i+1].pmStart`, the
 * search picks `lines[i+1]` (the NEXT line). The position belongs to the
 * leading edge of the next line, matching the in-range membership check —
 * `pmPos` equal to `lines[i+1].pmStart` is inside that line's range. Pinned
 * by the multi-paragraph test in `caretPosition.test.ts`.
 *
 * For pmPos before `lines[0].pmStart` (structural positions like the
 * pre-paragraph-open token at `pmPos === 0`), we return 0 — the caller's
 * downstream logic (`locateInRuns`) then clamps to the first run's leading
 * edge so the caret renders at the line start, not the trailing edge.
 */
function findLineForPos(pmPos: number, lines: LayoutLine[]): number {
  if (lines.length === 0) return 0;
  if (pmPos < lines[0]!.pmStart) return 0;
  // Binary search for the largest index i where lines[i].pmStart <= pmPos.
  let lo = 0;
  let hi = lines.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lines[mid]!.pmStart <= pmPos) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

/**
 * Locate which run owns `pmPos` and the per-run code-unit offset. At a
 * boundary between two runs on the same line, prefer the next run so the
 * caret reads the following character's marks.
 *
 * When `pmPos` precedes the first run's `pmStart` (structural positions like
 * the pre-paragraph-open token), clamp to the first run's leading edge —
 * runOffset=0 — so the caret sits at the line start, not the trailing edge
 * of the last run.
 */
function locateInRuns(
  runs: LayoutRun[],
  pmPos: number,
): { runIndex: number; runOffset: number; run: LayoutRun } {
  if (pmPos < runs[0]!.pmStart) {
    return { runIndex: 0, runOffset: 0, run: runs[0]! };
  }
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i]!;
    if (pmPos >= run.pmStart && pmPos <= run.pmEnd) {
      // At a run-end boundary that also begins the next run on this line,
      // prefer the next run.
      if (pmPos === run.pmEnd && i < runs.length - 1) {
        const next = runs[i + 1]!;
        if (next.pmStart === pmPos) {
          return { runIndex: i + 1, runOffset: 0, run: next };
        }
      }
      return { runIndex: i, runOffset: Math.max(0, pmPos - run.pmStart), run };
    }
  }
  const last = runs[runs.length - 1]!;
  return {
    runIndex: runs.length - 1,
    runOffset: last.pmEnd - last.pmStart,
    run: last,
  };
}

/**
 * Convert a PM-position offset within a run (in source-text code units) to an
 * inline-axis pixel offset, using per-glyph advances. `graphemeToSourceCodeUnit[i]`
 * gives the source code-unit offset of the i-th grapheme; we count how many
 * graphemes precede `runOffset` and sum their advances.
 */
function inlineOffsetForRunOffset(run: LayoutRun, runOffset: number): number {
  if (runOffset <= 0) return 0;
  if (run.glyphAdvances.length === 0) return run.inlineSize;

  let graphemeIndex = -1;
  for (let i = 0; i < run.graphemeToSourceCodeUnit.length; i++) {
    if (run.graphemeToSourceCodeUnit[i]! < runOffset) {
      graphemeIndex = i;
    } else {
      break;
    }
  }
  if (graphemeIndex < 0) return 0;
  return run.glyphAdvances[graphemeIndex] ?? run.inlineSize;
}

export interface LocatePMPosAtInlineOptions {
  line: LayoutLine;
  targetInlineStart: number;
  containerInlineSize: number;
}

export function locatePMPosAtInline(opts: LocatePMPosAtInlineOptions): number {
  const { line, targetInlineStart, containerInlineSize } = opts;
  if (line.runs.length === 0) return line.pmStart;

  const lineStart = lineStartX(line, containerInlineSize);
  const localTarget = targetInlineStart - lineStart;
  if (localTarget <= 0) {
    // Before the first run — return its start.
    return line.runs[0]!.pmStart;
  }

  // Walk the canonical run origins when present; in-thread layouts retain the
  // contiguous-flow fallback.
  for (let runIndex = 0; runIndex < line.runs.length; runIndex++) {
    const run = line.runs[runIndex]!;
    const cursor = inlineOffsetOfRun(line.runs, runIndex);
    const runEnd = cursor + run.inlineSize;
    if (localTarget <= runEnd) {
      const withinRun = Math.max(0, localTarget - cursor);
      const graphemeIndex = closestGraphemeTrailingEdge(
        run.glyphAdvances,
        withinRun,
      );
      if (graphemeIndex < 0) {
        // Before first grapheme — clamp to run start.
        return run.pmStart;
      }
      // Snap to leading vs trailing edge of the chosen grapheme.
      const trailing = run.glyphAdvances[graphemeIndex]!;
      const leading =
        graphemeIndex === 0 ? 0 : run.glyphAdvances[graphemeIndex - 1]!;
      const closerToLeading = withinRun - leading < trailing - withinRun;
      if (closerToLeading) {
        // Leading edge of grapheme[graphemeIndex] = position before this grapheme.
        return run.pmStart + (run.graphemeToSourceCodeUnit[graphemeIndex] ?? 0);
      }
      // Trailing edge = position after this grapheme = source code unit of grapheme[graphemeIndex+1].
      const nextSource = run.graphemeToSourceCodeUnit[graphemeIndex + 1];
      if (nextSource !== undefined) {
        return run.pmStart + nextSource;
      }
      return run.pmEnd;
    }
  }
  return line.pmEnd;
}

/** Resolved inline origin of a run in its visual line. */
export function inlineOffsetOfRun(
  runs: readonly LayoutRun[],
  index: number,
): number {
  const explicit = runs[index]?.inlineOffset;
  if (explicit !== undefined) return explicit;
  let cursor = 0;
  for (let i = 0; i < index; i++) cursor += runs[i]!.inlineSize;
  return cursor;
}

/**
 * Returns the index of the grapheme whose TRAILING edge is closest to `target`,
 * or -1 if target is before the first grapheme's trailing edge (i.e. we should
 * compare against the leading edge of the first grapheme).
 *
 * Linear scan for now — runs are typically small. Binary search is a future
 * optimisation when profiling shows it.
 */
function closestGraphemeTrailingEdge(
  advances: readonly number[],
  target: number,
): number {
  if (advances.length === 0) return -1;
  if (target <= 0) return 0;
  if (target >= advances[advances.length - 1]!) return advances.length - 1;
  for (let i = 0; i < advances.length; i++) {
    if (advances[i]! >= target) return i;
  }
  return advances.length - 1;
}

export interface ExpandSelectionOptions {
  pmPos: number;
  layout: LayoutResult;
}

const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

/**
 * Expands a position to the surrounding word boundary. Word = run of
 * letter/number/underscore chars; clicking on whitespace selects the
 * whitespace block instead (matches typical double-click UX).
 *
 * Operates over a single line's reconstructed source text (concatenating
 * each run's `sourceText`). Word boundaries don't cross line breaks.
 */
export function expandSelectionToWord(opts: ExpandSelectionOptions): {
  from: number;
  to: number;
} {
  const { pmPos, layout } = opts;
  const lineIndex = findLineForPos(pmPos, layout.lines);
  const line = layout.lines[lineIndex]!;
  if (line.runs.length === 0) return { from: line.pmStart, to: line.pmEnd };

  // Reconstruct line's source text + per-char pmPos.
  let lineText = '';
  let basePos = line.pmStart;
  const charToPos: number[] = [];
  for (const run of line.runs) {
    for (let i = 0; i < run.sourceText.length; i++) {
      lineText += run.sourceText[i];
      charToPos.push(basePos + i);
    }
    basePos += run.sourceText.length;
  }

  if (lineText.length === 0) return { from: line.pmStart, to: line.pmEnd };

  const relIndex = Math.max(
    0,
    Math.min(charToPos.length - 1, pmPos - line.pmStart),
  );
  const initialChar = lineText[relIndex] ?? '';
  const isWordChar = WORD_CHAR_RE.test(initialChar);

  let start = relIndex;
  let end = relIndex;
  if (isWordChar) {
    while (start > 0 && WORD_CHAR_RE.test(lineText[start - 1] ?? '')) start--;
    while (end < lineText.length && WORD_CHAR_RE.test(lineText[end] ?? ''))
      end++;
  } else {
    while (start > 0 && !WORD_CHAR_RE.test(lineText[start - 1] ?? '')) start--;
    while (end < lineText.length && !WORD_CHAR_RE.test(lineText[end] ?? ''))
      end++;
  }

  // Snap [start, end) to grapheme boundaries so a double-click on an astral
  // char (emoji / ZWJ sequence / combining cluster) never bisects it into lone
  // surrogates — the word-scan above walks UTF-16 code units, so it can land on
  // a surrogate half and cut mid-grapheme.
  const graphemeStarts = graphemeBoundaries(lineText);
  for (let i = graphemeStarts.length - 1; i >= 0; i--) {
    if (graphemeStarts[i]! <= start) {
      start = graphemeStarts[i]!;
      break;
    }
  }
  let snappedEnd = lineText.length;
  for (const b of graphemeStarts) {
    if (b >= end) {
      snappedEnd = b;
      break;
    }
  }
  end = snappedEnd;

  return {
    from: charToPos[start] ?? line.pmStart,
    to: end < charToPos.length ? charToPos[end]! : line.pmEnd,
  };
}

/**
 * Expands a position to the bounds of the paragraph containing it.
 * Paragraph = all lines sharing the same `paragraphIndex`.
 */
export function expandSelectionToParagraph(opts: ExpandSelectionOptions): {
  from: number;
  to: number;
} {
  const { pmPos, layout } = opts;
  const lineIndex = findLineForPos(pmPos, layout.lines);
  const target = layout.lines[lineIndex]!;
  const paragraphIndex = target.paragraphIndex;
  let from = target.pmStart;
  let to = target.pmEnd;
  for (const line of layout.lines) {
    if (line.paragraphIndex === paragraphIndex) {
      if (line.pmStart < from) from = line.pmStart;
      if (line.pmEnd > to) to = line.pmEnd;
    }
  }
  return { from, to };
}
