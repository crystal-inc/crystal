import type { LayoutLine, LayoutResult, LayoutRun } from './types';
import { AUTO_LINE_HEIGHT_MULTIPLIER } from './measure';
import { lineStartX } from './layout';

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
 * caller is responsible for layering the node's own world transform on top.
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
  /**
   * CSS color string of the run the caret height was sampled from — same
   * priority order as {@link CaretPosition.fontSize}: following char →
   * preceding char → `storedMarks` `color` mark → `DEFAULT_CARET_COLOR`.
   * Consumers convert to renderer-native ints via `cssToPixi` from
   * `@repo/paint`.
   */
  color: string;
}

const DEFAULT_FONT_SIZE = 16;
const DEFAULT_CARET_COLOR = '#000000';

/**
 * Map a ProseMirror document position to a caret rectangle within a laid-out
 * text document. Pure — does not read or mutate the layout, doc, or any
 * external state.
 *
 * NOTE: x within a run is computed by linear interpolation —
 * `(offset / run.text.length) * run.width`. This is approximate for
 * proportional fonts (`i` is narrower than `W`); precise per-glyph advances
 * are a follow-up once measurement surfaces them.
 */
export function mapPMPosToLayout(
  pmPos: number,
  layout: LayoutResult,
  boxWidth: number,
  storedMarks: readonly CaretMarkLike[] | null,
): CaretPosition {
  const lines = layout.lines;
  if (lines.length === 0) {
    return emptyDocFallback(storedMarks);
  }

  const lineIndex = findLineForPos(pmPos, lines);
  const line = lines[lineIndex]!;
  const lineLeftX = lineStartX(line, boxWidth);

  // Empty line — caret sits at the line's left edge, height from
  // storedMarks / default.
  if (line.runs.length === 0) {
    const { fontSize, height, color } = resolveFallback(storedMarks);
    return { line: lineIndex, x: lineLeftX, y: line.y, height, fontSize, color };
  }

  const { runIndex, runOffset, run } = locateInRuns(line.runs, pmPos);
  const xWithinRun = run.text.length === 0
    ? 0
    : (runOffset / run.text.length) * run.width;
  let priorRunsWidth = 0;
  for (let i = 0; i < runIndex; i++) priorRunsWidth += line.runs[i]!.width;
  const x = lineLeftX + priorRunsWidth + xWithinRun;

  const { fontSize, height, color } = resolveCharStyle(line, runIndex, runOffset, storedMarks);

  return { line: lineIndex, x, y: line.y, height, fontSize, color };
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
 * character offset within that run. Position at the boundary between two
 * runs on the same line maps to the next run's offset 0. Caller must have
 * already verified via `findLineForPos` that `pmPos` lies inside the line's
 * run range; this function assumes that precondition.
 */
function locateInRuns(
  runs: readonly LayoutRun[],
  pmPos: number,
): { runIndex: number; runOffset: number; run: LayoutRun } {
  // Find the first run whose range contains pmPos. Then apply the boundary
  // preference: when pmPos sits exactly at a run's end and the next run on
  // the line begins at the same position, prefer the next run (so the
  // caret-height rule reads the following character's marks).
  const i = runs.findIndex((r) => pmPos >= r.pmStart && pmPos <= r.pmEnd);
  const run = runs[i]!;
  if (pmPos === run.pmEnd && i < runs.length - 1) {
    const next = runs[i + 1]!;
    if (next.pmStart === pmPos) {
      return { runIndex: i + 1, runOffset: 0, run: next };
    }
  }
  return { runIndex: i, runOffset: pmPos - run.pmStart, run };
}

/**
 * Caret height + color priority: following char on the same line → preceding
 * char → fallback. Returns the resolved fontSize, its product with the
 * caret's effective line-height multiplier, and the CSS color string of the
 * sampled run.
 *
 * Caret-style rule, in priority order:
 *   1. If a character follows the cursor in the same line → that char's
 *      fontSize / color marks.
 *   2. Else if a character precedes the cursor in the same line → the
 *      preceding char's fontSize / color.
 *   3. Else (empty doc / empty line) → `storedMarks` fontSize/color, or
 *      defaults (16px / `DEFAULT_CARET_COLOR`).
 *
 * Trailing-position rule: when `pmPos` lands exactly at a wrap boundary that
 * both ends one line AND begins the next, the caret stays on the previous
 * line at its visual end. This matches the editor convention that pressing
 * End on a wrapped line shows the caret at the right edge, not at column 0
 * of the next line.
 */
function resolveCharStyle(
  line: LayoutLine,
  runIndex: number,
  runOffset: number,
  storedMarks: readonly CaretMarkLike[] | null,
): { fontSize: number; height: number; color: string } {
  const runs = line.runs;
  const run = runs[runIndex]!;

  // Rule 1: a character follows the cursor in the same line.
  // - Cursor strictly inside a run → the run itself is the "following" run.
  // - Cursor at run boundary with a next run on the same line → next run.
  if (runOffset < run.text.length) {
    return { fontSize: run.fontSize, height: run.height, color: run.color };
  }
  // runOffset === run.text.length — at the end of this run.
  if (runIndex < runs.length - 1) {
    const next = runs[runIndex + 1]!;
    return { fontSize: next.fontSize, height: next.height, color: next.color };
  }

  // Rule 2: no following character on this line — use preceding run.
  // (The preceding character is in the current run as long as run.text isn't
  // empty.)
  if (run.text.length > 0) {
    return { fontSize: run.fontSize, height: run.height, color: run.color };
  }

  // Rule 3: fallback.
  return resolveFallback(storedMarks);
}

function resolveFallback(storedMarks: readonly CaretMarkLike[] | null): {
  fontSize: number;
  height: number;
  color: string;
} {
  const fontSize = readFontSizeFromMarks(storedMarks) ?? DEFAULT_FONT_SIZE;
  const color = readColorFromMarks(storedMarks) ?? DEFAULT_CARET_COLOR;
  return { fontSize, height: fontSize * AUTO_LINE_HEIGHT_MULTIPLIER, color };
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

function emptyDocFallback(storedMarks: readonly CaretMarkLike[] | null): CaretPosition {
  const { fontSize, height, color } = resolveFallback(storedMarks);
  return { line: 0, x: 0, y: 0, height, fontSize, color };
}

/**
 * One node-local rectangle covering part of a selection. Multi-line selections
 * fan out into N rects — one per line touched — clipped to actual glyph bounds
 * so the highlight wraps the letters, not the container.
 */
export interface SelectionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Width of the marker rendered on an otherwise-empty line covered by a
 * non-collapsed selection — small enough to look like a thin caret-band, wide
 * enough to be visible.
 */
const EMPTY_LINE_SELECTION_MARKER_PX = 4;

/**
 * Build node-local selection rectangles for the ProseMirror range `[from, to]`.
 * Returns one rectangle per visible line the range touches, with widths
 * clipped to the laid-out glyph bounds on each line. Collapsed selections
 * return `[]` — caret rendering handles that case.
 */
export function buildSelectionRects(
  from: number,
  to: number,
  layout: LayoutResult,
  boxWidth: number,
): SelectionRect[] {
  if (from === to) return [];
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);

  const rects: SelectionRect[] = [];
  for (const line of layout.lines) {
    if (hi <= line.pmStart) break;
    if (lo >= line.pmEnd && line.runs.length > 0) continue;
    // Empty lines have pmStart === pmEnd; include them when the selection
    // strictly straddles that point.
    if (line.runs.length === 0 && (lo > line.pmStart || hi < line.pmStart)) continue;

    if (line.runs.length === 0) {
      rects.push({
        x: lineStartX(line, boxWidth),
        y: line.y,
        width: EMPTY_LINE_SELECTION_MARKER_PX,
        height: line.height,
      });
      continue;
    }

    const clampedFrom = Math.max(lo, line.pmStart);
    const clampedTo = Math.min(hi, line.pmEnd);
    const fromCaret = mapPMPosToLayout(clampedFrom, layout, boxWidth, null);
    const toCaret = mapPMPosToLayout(clampedTo, layout, boxWidth, null);
    rects.push({
      x: fromCaret.x,
      y: line.y,
      width: Math.max(0, toCaret.x - fromCaret.x),
      height: line.height,
    });
  }
  return rects;
}
