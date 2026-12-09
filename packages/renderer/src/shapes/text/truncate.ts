import type { LayoutLine, LayoutOptions, LayoutRun } from './types';
import {
  applyTextCase,
  approximateGraphemeAdvances,
  getMeasureContext,
  measureRunWidth,
} from './measure';
import { buildCanvasFontString } from './fontString';
import type { GeometryProjectionEnvironment } from '../../geometry-projection/environment';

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
  environment?: GeometryProjectionEnvironment,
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

  const ellipsized = ellipsizeLine(last, lineAvailableWidth(last), environment);
  sliced[lastIdx] = ellipsized;
  return { lines: sliced, truncated: true };
}

function computeVisibleLineCount(
  lines: LayoutLine[],
  options: LayoutOptions,
): number {
  const max =
    options.maxLines !== null ? options.maxLines : Number.POSITIVE_INFINITY;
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
 * Mutable working-copy of a LayoutRun used during ellipsizing — tracks the
 * GRAPHEME count kept off the source run rather than mutating `text` directly,
 * so we can recompute `glyphAdvances` / `graphemeToCodeUnit` /
 * `graphemeToSourceCodeUnit` / `sourceText` / `pmEnd` exactly once at the
 * end against the FINAL grapheme count.
 */
interface PendingRun {
  source: LayoutRun;
  /** Number of graphemes from the source's transformed text to keep. */
  keptGraphemes: number;
}

/**
 * Trim graphemes from the end of the line until the ellipsis fits within
 * `availableWidth`. Works run-by-run from the tail so marks are preserved on
 * the surviving glyphs. Uses grapheme boundaries (not raw code units) so
 * surrogate pairs / ZWJ sequences are never split mid-character.
 *
 * After truncation, recomputes every dependent array on the surviving runs
 * (`glyphAdvances`, `graphemeToCodeUnit`, `graphemeToSourceCodeUnit`,
 * `sourceText`, `pmEnd`, `inlineSize`) against the FINAL text — including the
 * trailing ellipsis on the last surviving run. The ellipsis grapheme has no
 * source counterpart; its `graphemeToSourceCodeUnit` entry points at the end
 * of the truncated source slice so caret positions near the ellipsis land at
 * the last valid source code unit.
 */
function ellipsizeLine(
  line: LayoutLine,
  availableWidth: number,
  environment?: GeometryProjectionEnvironment,
): LayoutLine {
  if (line.runs.length === 0) {
    return { ...line, isTruncated: true };
  }
  const ctx = environment?.createMeasureContext() ?? getMeasureContext();
  // Build pending state: every source run starts with all its graphemes kept.
  const pending: PendingRun[] = line.runs.map((source) => ({
    source,
    keptGraphemes: source.graphemeToCodeUnit.length,
  }));

  // Returns the text the run would render with `kept` graphemes from `source`.
  const sliceTransformed = (source: LayoutRun, kept: number): string => {
    if (kept >= source.graphemeToCodeUnit.length) return source.text;
    if (kept <= 0) return '';
    const endCodeUnit = source.graphemeToCodeUnit[kept] ?? source.text.length;
    return source.text.slice(0, endCodeUnit);
  };

  const measureLineWith = (
    rs: PendingRun[],
    extra: string,
    extraOnLast: boolean,
  ): number => {
    let w = 0;
    for (let i = 0; i < rs.length; i++) {
      const p = rs[i]!;
      const run = p.source;
      const text = sliceTransformed(run, p.keptGraphemes);
      ctx.font = buildCanvasFontString(run);
      const transformed = applyTextCase(text, run.textCase);
      w += measureRunWidth(
        ctx,
        transformed,
        run.letterSpacing,
        environment?.segmentGraphemes,
      );
      if (extraOnLast && i === rs.length - 1 && extra.length > 0) {
        // Ellipsis is measured against the last run's marks (its tail
        // becomes the ellipsis attachment point). When the run still has a
        // preceding kept grapheme, the ellipsis joins it with one extra
        // letterSpacing gap — matching `rebuildRun`'s per-grapheme
        // `cumWidth += segWidth + (g > 0 ? letterSpacing : 0)` for the
        // appended ellipsis. Omitting it under-measured the line by one
        // letterSpacing, so the fit-loop stopped a grapheme too early and the
        // result overflowed the box whenever letter-spacing was non-zero.
        w += measureRunWidth(
          ctx,
          extra,
          run.letterSpacing,
          environment?.segmentGraphemes,
        );
        if (p.keptGraphemes > 0) w += run.letterSpacing;
      }
    }
    return w;
  };

  // Pop one grapheme at a time from the rightmost non-empty run.
  while (measureLineWith(pending, ELLIPSIS, true) > availableWidth) {
    let lastIdx = pending.length - 1;
    while (lastIdx >= 0 && pending[lastIdx]!.keptGraphemes === 0) lastIdx--;
    if (lastIdx < 0) break;
    const target = pending[lastIdx]!;
    target.keptGraphemes -= 1;
    if (target.keptGraphemes === 0 && pending.length > 1) {
      pending.pop();
    }
  }

  // Rebuild each surviving run from scratch against its kept grapheme count.
  // Ellipsis lands on the LAST surviving run — its glyph map gets one extra
  // entry mapping to the end of the truncated source slice.
  const runs: LayoutRun[] = [];
  const lastPendingIdx = pending.length - 1;
  for (let i = 0; i < pending.length; i++) {
    const { source, keptGraphemes } = pending[i]!;
    const isLast = i === lastPendingIdx;
    runs.push(rebuildRun(source, keptGraphemes, isLast, environment));
  }

  const totalInlineSize = runs.reduce((sum, r) => sum + r.inlineSize, 0);
  // Line's pmEnd mirrors the last run's pmEnd (same rule layout.ts uses when
  // first composing lines). If runs is empty (degenerate case the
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

/**
 * Rebuild a LayoutRun from its source after truncation — recomputes the
 * dependent arrays so caret geometry + hit-testing read accurate values for
 * the surviving glyphs. When `appendEllipsis` is true, appends the ellipsis
 * grapheme to the transformed text and adds a trailing entry to each glyph
 * map (with no source counterpart — points at the end of the truncated
 * source slice).
 */
function rebuildRun(
  source: LayoutRun,
  keptGraphemes: number,
  appendEllipsis: boolean,
  environment?: GeometryProjectionEnvironment,
): LayoutRun {
  // Derive the transformed-text slice + corresponding source-text slice from
  // the kept-grapheme count. Both slices use the source's grapheme maps as
  // the index lookup so length-changing textCase transforms ('ß' → 'SS') keep
  // their source ↔ transformed correspondence after truncation.
  const fullGraphemeCount = source.graphemeToCodeUnit.length;
  const kept = Math.max(0, Math.min(keptGraphemes, fullGraphemeCount));
  const transformedEnd =
    kept >= fullGraphemeCount
      ? source.text.length
      : (source.graphemeToCodeUnit[kept] ?? source.text.length);
  const transformedText = source.text.slice(0, transformedEnd);
  const sourceEnd =
    kept >= fullGraphemeCount
      ? source.sourceText.length
      : (source.graphemeToSourceCodeUnit[kept] ?? source.sourceText.length);
  const sourceText = source.sourceText.slice(0, sourceEnd);

  // Build the FINAL rendered text (including ellipsis if applicable).
  const finalText = appendEllipsis
    ? transformedText + ELLIPSIS
    : transformedText;

  // Recompute per-grapheme advances against the FINAL text via the shared
  // metrics walk (same source wrap.ts's buildRunsFromGlyphs uses, so ellipsis
  // geometry stays in lockstep with the laid-out runs).
  const ctx = environment?.createMeasureContext() ?? getMeasureContext();
  ctx.font = buildCanvasFontString(source);
  const { graphemeStarts, glyphAdvances, inlineSize } =
    approximateGraphemeAdvances(
      ctx,
      finalText,
      source.letterSpacing,
      environment?.segmentGraphemes,
    );

  // graphemeToSourceCodeUnit for the kept graphemes: take a prefix of the
  // source run's map. The ellipsis grapheme (when present) has no source
  // counterpart — map it to the end of the truncated source slice so caret
  // positions adjacent to the ellipsis land at the last valid source offset.
  const graphemeToSourceCodeUnit = source.graphemeToSourceCodeUnit.slice(
    0,
    kept,
  );
  if (appendEllipsis) {
    graphemeToSourceCodeUnit.push(sourceText.length);
  }

  return {
    ...source,
    text: finalText,
    inlineSize,
    glyphAdvances,
    graphemeToCodeUnit: graphemeStarts,
    sourceText,
    graphemeToSourceCodeUnit,
    // Tighten pmEnd to the truncated source slice — the ellipsis itself has
    // no PM counterpart and must NOT extend pmEnd past the surviving content.
    pmEnd: source.pmStart + sourceEnd,
  };
}
