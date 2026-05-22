import type { LayoutLine, LayoutOptions } from './types';
import { applyTextCase, getMeasureContext, measureRunWidth } from './measure';
import { buildCanvasFontString } from './fontString';

const ELLIPSIS = '\u2026';

/**
 * Apply textTruncation + maxLines + fixed-box fit-truncation. Behaviour:
 *
 * - `textTruncation === 'none'` — return lines unchanged. In fixed mode, lines
 *   past `boxHeight` will render past the box (CSS overflow: visible).
 * - `textTruncation === 'ending'` — compute the visible line count as the min
 *   of `maxLines` (if set) and `lines-that-fit-in-boxHeight` (only when
 *   autoResize === 'fixed'). Slice to that count and ellipsize the last
 *   visible line so the ellipsis fits within its available width.
 */
export function applyTruncation(
  lines: LayoutLine[],
  options: LayoutOptions,
  lineAvailableWidth: (line: LayoutLine) => number,
): { lines: LayoutLine[]; truncated: boolean } {
  if (options.textTruncation !== 'ending') {
    return { lines, truncated: false };
  }

  const visibleCount = computeVisibleLineCount(lines, options);
  if (visibleCount >= lines.length) {
    return { lines, truncated: false };
  }

  const sliced = lines.slice(0, Math.max(1, visibleCount));
  const lastIdx = sliced.length - 1;
  const last = sliced[lastIdx];
  if (!last) return { lines: sliced, truncated: true };

  const ellipsized = ellipsizeLine(last, lineAvailableWidth(last));
  sliced[lastIdx] = ellipsized;
  return { lines: sliced, truncated: true };
}

function computeVisibleLineCount(lines: LayoutLine[], options: LayoutOptions): number {
  const max = options.maxLines !== null ? options.maxLines : Number.POSITIVE_INFINITY;
  if (options.autoResize !== 'fixed') {
    return Math.min(max, lines.length);
  }
  // Fixed mode — also clip by what fits in boxHeight.
  let used = 0;
  let count = 0;
  for (const line of lines) {
    const next = used + line.spacingAbove + line.blockSize;
    if (next > options.boxHeight && count > 0) break;
    used = next;
    count++;
  }
  return Math.min(max, count);
}

/**
 * Trim characters from the end of the line until the ellipsis fits within
 * `availableWidth`. Works run-by-run from the tail so marks are preserved on
 * the surviving glyphs.
 */
function ellipsizeLine(line: LayoutLine, availableWidth: number): LayoutLine {
  if (line.runs.length === 0) {
    return { ...line, isTruncated: true };
  }
  const ctx = getMeasureContext();
  const runs = line.runs.map((r) => ({ ...r, text: r.text }));

  const measureLineWith = (
    rs: typeof runs,
    extra: string,
    extraOnLast: boolean,
  ): number => {
    let w = 0;
    for (let i = 0; i < rs.length; i++) {
      const run = rs[i]!;
      ctx.font = buildCanvasFontString(run);
      const transformed = applyTextCase(run.text, run.textCase);
      w += measureRunWidth(ctx, transformed, run.letterSpacing);
      if (extraOnLast && i === rs.length - 1 && extra.length > 0) {
        // Ellipsis is measured against the last run's marks (its tail
        // becomes the ellipsis attachment point).
        w += measureRunWidth(ctx, extra, run.letterSpacing);
      }
    }
    return w;
  };

  // Pop one character at a time from the rightmost non-empty run.
  while (measureLineWith(runs, ELLIPSIS, true) > availableWidth) {
    let lastIdx = runs.length - 1;
    while (lastIdx >= 0 && runs[lastIdx]!.text.length === 0) lastIdx--;
    if (lastIdx < 0) break;
    const target = runs[lastIdx]!;
    target.text = target.text.slice(0, -1);
    if (target.text.length === 0 && runs.length > 1) {
      runs.pop();
    }
  }

  // Tighten pmEnd to match the truncated text BEFORE we append the visual
  // ellipsis. Each surviving run's pmEnd must equal `pmStart + text.length`
  // so caret-position / selection-rect mapping resolves PM positions
  // against the actual surviving glyphs — without this, clicking near the
  // ellipsis would place the caret at the original (un-truncated) document
  // position. The ellipsis itself is renderer-injected, has no PM
  // counterpart, and must NOT extend pmEnd past the truncated content.
  for (const run of runs) {
    run.pmEnd = run.pmStart + run.text.length;
  }

  // Append ellipsis to last run (visual only — pmEnd already settled above).
  const tail = runs[runs.length - 1];
  if (tail) tail.text = tail.text + ELLIPSIS;

  // Re-measure each run's `inlineSize` since text changed.
  for (const run of runs) {
    ctx.font = buildCanvasFontString(run);
    run.inlineSize = measureRunWidth(ctx, applyTextCase(run.text, run.textCase), run.letterSpacing);
  }

  const totalInlineSize = runs.reduce((sum, r) => sum + r.inlineSize, 0);
  // Line's pmEnd mirrors the last run's pmEnd (same rule layout.ts uses
  // when first composing lines). If runs is empty (degenerate case the
  // early-return above guards against), keep the line's original pmEnd.
  const newPmEnd = runs.length > 0 ? runs[runs.length - 1]!.pmEnd : line.pmEnd;
  return {
    ...line,
    runs,
    inlineSize: totalInlineSize,
    pmEnd: newPmEnd,
    isLastLineOfParagraph: true,
    justifySlack: 0,
    isTruncated: true,
  };
}
