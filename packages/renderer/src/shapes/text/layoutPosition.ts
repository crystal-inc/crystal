import type { LayoutLine, LayoutResult, LayoutRun } from './types';
import { AUTO_LINE_HEIGHT_MULTIPLIER } from './measure';
import { computeAlignmentOffset } from './align';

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
 * coordinates are node-local (within the text node's transform box) — the
 * caller (TextShape / canvas overlay) is responsible for layering the node's
 * own world transform on top.
 */
export interface CaretPosition {
  /** Index into {@link LayoutResult.lines}. */
  line: number;
  /** Node-local x offset (within the text node's box). */
  x: number;
  /** Node-local y of the line top. */
  y: number;
  /** Caret height in node-local px. */
  height: number;
  /** Resolved fontSize used for height computation. */
  fontSize: number;
}

const DEFAULT_FONT_SIZE = 16;

/**
 * Map a ProseMirror document position to a caret rectangle within a laid-out
 * text document. Pure — does not read or mutate the layout, doc, or any
 * external state.
 *
 * Caret-height rule, in priority order:
 *   1. If a character follows the cursor in the same line → that char's
 *      fontSize mark.
 *   2. Else if a character precedes the cursor in the same line → the
 *      preceding char's fontSize.
 *   3. Else (empty doc / empty line) → `storedMarks` fontSize, or 16.
 *
 * Trailing-position rule: when `pmPos` lands exactly at a wrap boundary that
 * both ends one line AND begins the next, the caret stays on the previous
 * line at its visual end. This matches the editor convention that pressing
 * End on a wrapped line shows the caret at the right edge, not at column 0
 * of the next line.
 *
 * NOTE: x within a run is computed by linear interpolation —
 * `(offset / run.text.length) * run.width`. This is approximate for
 * proportional fonts (`i` is narrower than `W`); precise per-glyph advances
 * are a follow-up once measurement surfaces them.
 */
export function mapPMPosToLayout(
  pmPos: number,
  layout: LayoutResult,
  storedMarks: readonly CaretMarkLike[] | null,
): CaretPosition {
  const lines = layout.lines;
  if (lines.length === 0) {
    return emptyDocFallback(storedMarks);
  }

  const lineIndex = findLineForPos(pmPos, lines);
  const line = lines[lineIndex]!;
  const { lineLeftX } = lineGeometry(line);

  // Empty line — caret sits at the line's left edge, height from
  // storedMarks / default.
  if (line.runs.length === 0) {
    const { fontSize, height } = resolveFallbackFont(storedMarks);
    return { line: lineIndex, x: lineLeftX, y: line.y, height, fontSize };
  }

  const firstPm = line.runs[0]!.pmStart;
  const lastPm = line.runs.at(-1)!.pmEnd;
  // Clamp pmPos to this line's range — defensive against out-of-range input.
  const clamped = Math.max(firstPm, Math.min(lastPm, pmPos));

  const { runIndex, runOffset, run } = locateInRuns(line.runs, clamped);
  const xWithinRun = run.text.length === 0
    ? 0
    : (runOffset / run.text.length) * run.width;
  let priorRunsWidth = 0;
  for (let i = 0; i < runIndex; i++) priorRunsWidth += line.runs[i]!.width;
  const x = lineLeftX + priorRunsWidth + xWithinRun;

  const { fontSize, height } = resolveCharFont(line, runIndex, runOffset, storedMarks);

  return { line: lineIndex, x, y: line.y, height, fontSize };
}

/**
 * Pick the line that owns `pmPos`. Prefers in-range matches; falls back to
 * the closest line when no run-range contains the position (empty paragraphs,
 * positions just past the doc end). Applies the trailing-position rule: a
 * boundary `pmPos === line[i].lastRun.pmEnd === line[i+1].firstRun.pmStart`
 * stays on line `i`.
 */
function findLineForPos(pmPos: number, lines: readonly LayoutLine[]): number {
  // First pass: prefer the earliest line whose run-range strictly contains
  // pmPos (closed on the right). This naturally implements the
  // trailing-position rule — when pmPos sits at a wrap boundary that's
  // simultaneously the prior line's end and the next line's start, the prior
  // line wins because we iterate front-to-back.
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.runs.length === 0) continue;
    const start = line.runs[0]!.pmStart;
    const end = line.runs.at(-1)!.pmEnd;
    if (pmPos >= start && pmPos <= end) return i;
  }

  // Second pass: pmPos didn't land inside any run-range. Fall back to the
  // closest line by paragraph proximity — pick the line with the smallest
  // distance to pmPos based on its run-range (or treat empty lines as
  // matching any nearby position).
  let bestIdx = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    let dist: number;
    if (line.runs.length === 0) {
      // Empty line — has no concrete pm range. Treat it as matching any
      // not-yet-claimed position; prefer the first empty line we see.
      dist = 0;
    } else {
      const start = line.runs[0]!.pmStart;
      const end = line.runs.at(-1)!.pmEnd;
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
 * Find which run inside `line.runs` owns the position, and compute the
 * character offset within that run. Position equal to `run.pmEnd` is
 * preferred on the LATER run when one follows — but a position at the very
 * end of the line maps to the end of the final run.
 */
function locateInRuns(
  runs: readonly LayoutRun[],
  pmPos: number,
): { runIndex: number; runOffset: number; run: LayoutRun } {
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i]!;
    const inRange = pmPos >= run.pmStart && pmPos <= run.pmEnd;
    if (!inRange) continue;
    // Prefer the next run when pmPos sits exactly at the boundary (so the
    // caret-height rule reads the following character's marks).
    if (pmPos === run.pmEnd && i < runs.length - 1) {
      const next = runs[i + 1]!;
      if (next.pmStart === pmPos) {
        return { runIndex: i + 1, runOffset: 0, run: next };
      }
    }
    return { runIndex: i, runOffset: pmPos - run.pmStart, run };
  }
  // Shouldn't happen given findLineForPos clamping, but stay defensive.
  const last = runs[runs.length - 1]!;
  return { runIndex: runs.length - 1, runOffset: last.text.length, run: last };
}

/**
 * Caret height priority: following char on the same line → preceding char →
 * fallback. Returns the resolved fontSize used and its product with the
 * caret's effective line-height multiplier.
 */
function resolveCharFont(
  line: LayoutLine,
  runIndex: number,
  runOffset: number,
  storedMarks: readonly CaretMarkLike[] | null,
): { fontSize: number; height: number } {
  const runs = line.runs;
  const run = runs[runIndex]!;

  // Rule 1: a character follows the cursor in the same line.
  // - Cursor strictly inside a run → the run itself is the "following" run.
  // - Cursor at run boundary with a next run on the same line → next run.
  if (runOffset < run.text.length) {
    return { fontSize: run.fontSize, height: run.height };
  }
  // runOffset === run.text.length — at the end of this run.
  if (runIndex < runs.length - 1) {
    const next = runs[runIndex + 1]!;
    return { fontSize: next.fontSize, height: next.height };
  }

  // Rule 2: no following character on this line — use preceding run.
  // (The preceding character is in the current run as long as run.text isn't
  // empty.)
  if (run.text.length > 0) {
    return { fontSize: run.fontSize, height: run.height };
  }

  // Rule 3: fallback.
  return resolveFallbackFont(storedMarks);
}

function resolveFallbackFont(storedMarks: readonly CaretMarkLike[] | null): {
  fontSize: number;
  height: number;
} {
  const fromMarks = readFontSizeFromMarks(storedMarks);
  const fontSize = fromMarks ?? DEFAULT_FONT_SIZE;
  return { fontSize, height: fontSize * AUTO_LINE_HEIGHT_MULTIPLIER };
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

function emptyDocFallback(storedMarks: readonly CaretMarkLike[] | null): CaretPosition {
  const { fontSize, height } = resolveFallbackFont(storedMarks);
  return { line: 0, x: 0, y: 0, height, fontSize };
}

/**
 * Compute the x of the line's leftmost content (the x where the first glyph
 * of the first run lands). Combines list / paragraph indent with the
 * alignment offset. Mirrors {@link lineStartX} from `./layout.ts` but
 * operates on line geometry alone — we don't have boxWidth here, so we use
 * the line's own width for the alignment denominator. For left/justify
 * alignment, this equals listIndent + paragraphIndent (the alignment-offset
 * is zero), which is the only branch exercised today.
 */
function lineGeometry(line: LayoutLine): { lineLeftX: number } {
  const baseX = line.listIndent + line.paragraphIndent;
  // Without boxWidth here we can't reproduce center/right offsets exactly.
  // Pass `line.width` as availableWidth — equivalent to "no slack" — so
  // alignment offset collapses to 0 for the common cases. Centred / right-
  // aligned carets will need TextShape to pass boxWidth in once that surface
  // exists; today no caller does.
  const offset = computeAlignmentOffset(line.textAlign, line.width, line.width);
  return { lineLeftX: baseX + offset };
}
