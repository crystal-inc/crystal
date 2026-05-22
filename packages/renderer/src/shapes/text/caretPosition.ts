import type { LayoutLine, LayoutResult, LayoutRun } from './types';
import { AUTO_LINE_HEIGHT_MULTIPLIER } from './measure';
import { lineStartX } from './layout';

const DEFAULT_FONT_SIZE = 16;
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
    const color = readColorFromMarks(storedMarks) ?? DEFAULT_COLOR;
    // When storedMarks override the font size, the layout's measured
    // `line.blockSize` (derived from the paragraph's default font) no longer
    // reflects the caret's actual height. Synthesize from the mark instead so
    // the caret rectangle matches what the next typed character will produce.
    const blockSize =
      fontSizeFromMarks !== null ? fontSize * AUTO_LINE_HEIGHT_MULTIPLIER : line.blockSize;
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
  const priorRunsInlineSize = line.runs
    .slice(0, runIndex)
    .reduce((sum, r) => sum + r.inlineSize, 0);

  const xWithinRun = inlineOffsetForRunOffset(run, runOffset);

  return {
    line: lineIndex,
    inlineStart: lineStart + priorRunsInlineSize + xWithinRun,
    blockStart: line.blockStart,
    blockSize: line.blockSize,
    fontSize: run.fontSize,
    color: run.color,
  };
}

function emptyDocFallback(storedMarks: readonly CaretMarkLike[] | null): CaretPosition {
  const fontSize = readFontSizeFromMarks(storedMarks) ?? DEFAULT_FONT_SIZE;
  const color = readColorFromMarks(storedMarks) ?? DEFAULT_COLOR;
  return {
    line: 0,
    inlineStart: 0,
    blockStart: 0,
    blockSize: fontSize * AUTO_LINE_HEIGHT_MULTIPLIER,
    fontSize,
    color,
  };
}

function readFontSizeFromMarks(marks: readonly CaretMarkLike[] | null): number | null {
  if (!marks) return null;
  for (const mark of marks) {
    if (mark.type.name === 'fontSize') {
      const value = (mark.attrs as { value?: unknown }).value;
      if (typeof value === 'number') return value;
    }
  }
  return null;
}

function readColorFromMarks(marks: readonly CaretMarkLike[] | null): string | null {
  if (!marks) return null;
  for (const mark of marks) {
    if (mark.type.name === 'color') {
      const value = (mark.attrs as { value?: unknown }).value;
      if (typeof value === 'string') return value;
    }
  }
  return null;
}

/**
 * Pick the line that owns `pmPos`. Falls back to the closest line when no
 * run-range contains the position (empty paragraphs, positions just past the
 * doc end). Iterates front-to-back so a boundary `pmPos === line[i].lastRun.pmEnd
 * === line[i+1].firstRun.pmStart` stays on line `i` (trailing-position rule).
 */
function findLineForPos(pmPos: number, lines: LayoutLine[]): number {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.runs.length === 0) continue;
    const start = line.runs[0]!.pmStart;
    const end = line.runs[line.runs.length - 1]!.pmEnd;
    if (pmPos >= start && pmPos <= end) return i;
  }

  // pmPos didn't land inside any run-range. Pick the closest line by
  // proximity (empty lines match any position with distance 0).
  let bestIdx = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    let dist: number;
    if (line.runs.length === 0) {
      dist = 0;
    } else {
      const start = line.runs[0]!.pmStart;
      const end = line.runs[line.runs.length - 1]!.pmEnd;
      dist = pmPos < start ? start - pmPos : pmPos - end;
    }
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
      if (dist === 0) break;
    }
  }
  return bestIdx;
}

/**
 * Locate which run owns `pmPos` and the per-run code-unit offset. At a
 * boundary between two runs on the same line, prefer the next run so the
 * caret reads the following character's marks.
 */
function locateInRuns(runs: LayoutRun[], pmPos: number): { runIndex: number; runOffset: number; run: LayoutRun } {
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
  return { runIndex: runs.length - 1, runOffset: last.pmEnd - last.pmStart, run: last };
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
