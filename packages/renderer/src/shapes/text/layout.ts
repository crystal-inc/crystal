import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import type {
  LayoutLine,
  LayoutOptions,
  LayoutResult,
  LineHeightValue,
  TextAlign,
} from './types';
import {
  APPROXIMATE_BASELINE_RATIO,
  APPROXIMATE_LINE_HEIGHT_RATIO,
  DEFAULT_FONT_SIZE,
  resolveLineHeight,
} from './measure';
import { buildCanvasFontString } from './fontString';
import { wrapRunsIntoLines } from './wrap';
import { computeAlignmentOffset, computeJustifySlack } from './align';
import { applyTruncation } from './truncate';
import { applyVerticalAlign } from './verticalAlign';
import {
  collectParagraphs,
  type Block,
} from './layoutInternals/collectParagraphs';
import { computeListInfo } from './layoutInternals/computeListInfo';
import { extractRuns } from './layoutInternals/extractRuns';
import { splitRunsByCoverage } from './layoutInternals/coverageSplit';
import type {
  GeometryProjectionEnvironment,
  TextMeasureContext,
} from '../../geometry-projection/environment';

export type {
  LayoutOptions,
  LayoutResult,
  LayoutLine,
  LayoutRun,
} from './types';

/**
 * Walk a PM doc tree, group text-runs into lines respecting paragraph attrs,
 * list nesting, and the autoResize mode's wrapping rules. Returns measured
 * lines with absolute y positions ready for rendering.
 */
export function layoutTextDoc(
  fragment: Y.XmlFragment,
  options: LayoutOptions,
  environment?: GeometryProjectionEnvironment,
): LayoutResult {
  const json = yXmlFragmentToProsemirrorJSON(fragment) as Block;
  // An explicit, hashed projection environment may supply authoritative font
  // vertical metrics. The ambient editor path stays approximate here because
  // render-core metrics own its intrinsic box and Auto Layout baseline.
  const baselineMeasureContext = environment?.createMeasureContext();
  const baselineMetrics = new Map<
    string,
    { readonly ascent: number; readonly descent: number } | null
  >();
  // The autoResize mode decides whether we wrap and against what width.
  // `auto-height` and `fixed` wrap at boxWidth; `auto-width` and `auto-both`
  // render single-line / no-wrap. In `auto-width` we additionally stop after
  // the first paragraph's first line — the mode means "label-style single
  // line", so multi-paragraph content gets clipped to its first visible line.
  const shouldWrap =
    options.autoResize === 'fixed' || options.autoResize === 'auto-height';
  // A NaN / non-positive boxWidth (corrupt transform) would make availableWidth
  // NaN or 0 and collapse the layout to one grapheme per line (NaN: every fit
  // check is `<= NaN` = false; 0: nothing ever fits). Treat an invalid wrap
  // width as "no wrap" — a clean single line beats garbage.
  const validWrapWidth =
    Number.isFinite(options.boxWidth) && options.boxWidth > 0;
  const wrapWidth =
    shouldWrap && validWrapWidth ? options.boxWidth : Number.POSITIVE_INFINITY;

  const paragraphs = collectParagraphs(json);
  const documentIsEmpty = paragraphs.every(({ block }) =>
    (block.content ?? []).every(
      (child) => child.type !== 'text' || (child.text ?? '').length === 0,
    ),
  );

  let lines: LayoutLine[] = [];
  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const {
      block,
      ancestors,
      paragraphIndex,
      isFirstParagraphInListItem,
      pmContentStart,
    } = paragraphs[pIdx]!;
    // Step 1 — extract a flat sequence of runs from PM content (one
    // UnwrappedRun per text node, each carrying its resolved marks).
    // Step 2 — split runs by font coverage. Where the primary font lacks
    // a glyph for a grapheme cluster, the cluster swaps to a fallback
    // font (Inter same weight+italic for most cases; Noto Sans JP/SC/KR
    // for CJK). Cluster-aware (combining marks, ZWJ emoji, variation
    // selectors stay together). Cold-start (harfbuzzjs not loaded yet)
    // passes runs through unchanged; font registration invalidates geometry
    // so the next projection can split the runs with complete coverage data.
    const unwrappedRuns = splitRunsByCoverage(
      extractRuns(block, pmContentStart),
      environment,
    );

    const listInfo = computeListInfo(ancestors);
    const paragraphSpacing = Number(block.attrs?.paragraphSpacing ?? 0);
    const paragraphIndent = Number(block.attrs?.paragraphIndent ?? 0);
    const textAlign = ((block.attrs?.textAlign as TextAlign | undefined) ??
      'left') as TextAlign;

    const listSpacing = listInfo ? listInfo.listSpacing : 0;
    const listIndent = listInfo ? listInfo.indent : 0;

    // First line of paragraph uses paragraphIndent; subsequent wrapped lines
    // start flush. The available width also varies with paragraphIndent for
    // the first line — wider lines get less room for the same content.
    const availableWidth = isFinite(wrapWidth)
      ? Math.max(0, wrapWidth - listIndent)
      : wrapWidth;

    // The wrap pass receives a fixed availableWidth and produces lines.
    // paragraphIndent reduces the FIRST line's effective width; we model that
    // by shaving paragraphIndent off availableWidth only for the first run's
    // wrap budget. Since the wrap algorithm treats availableWidth as global,
    // we approximate: when paragraphIndent > 0 AND wrapping AND it would
    // cause a first-line break, the algorithm naturally moves overflow to
    // line 2 which has full width — acceptable approximation for v1.
    const wrapped = wrapRunsIntoLines(
      unwrappedRuns,
      availableWidth,
      environment,
    );

    for (let lineIdx = 0; lineIdx < wrapped.length; lineIdx++) {
      const wrappedLine = wrapped[lineIdx]!;
      const isFirst = lineIdx === 0;
      const isLast = lineIdx === wrapped.length - 1;
      const lineInlineSize = wrappedLine.runs.reduce(
        (sum, r) => sum + r.inlineSize,
        0,
      );
      const lineBlockSize = wrappedLine.runs.reduce(
        (max, r) => Math.max(max, r.blockSize),
        wrappedLine.runs.length === 0
          ? defaultEmptyLineHeight(
              block,
              documentIsEmpty ? options.emptyDocumentStyle : undefined,
            )
          : 0,
      );

      const indentForLine = isFirst ? paragraphIndent : 0;
      const alignAvailableWidth = isFinite(availableWidth)
        ? availableWidth - indentForLine
        : availableWidth;

      // List prefix only on the first line of the list_item's first
      // paragraph — wrapped continuation lines are flush with the list's
      // hanging indent (already baked into listIndent).
      const listPrefix =
        listInfo && isFirst && isFirstParagraphInListItem
          ? listInfo.prefix
          : null;

      // Paragraph and list spacing only apply ABOVE the FIRST line of a
      // paragraph / list_item. Wrapped continuation lines have no extra gap.
      let spacingAbove = 0;
      if (isFirst) {
        if (listInfo && isFirstParagraphInListItem) {
          // First paragraph of a list_item — gap is listSpacing (skipped on
          // the very first item in its parent list).
          spacingAbove = listInfo.isFirstItemInList ? 0 : listSpacing;
        } else if (pIdx > 0) {
          // First line of a non-first paragraph — paragraphSpacing applies.
          spacingAbove = paragraphSpacing;
        }
      }

      // Lines with runs derive their pm-range from first/last run. Empty
      // lines (empty paragraph) inherit the paragraph's content position —
      // pmStart === pmEnd because there are no glyphs to span.
      const pmStart =
        wrappedLine.runs.length > 0
          ? wrappedLine.runs[0]!.pmStart
          : pmContentStart;
      const pmEnd =
        wrappedLine.runs.length > 0
          ? wrappedLine.runs.at(-1)!.pmEnd
          : pmContentStart;

      lines.push({
        runs: wrappedLine.runs,
        baseline: baselineMeasureContext
          ? resolveLineBaseline(
              wrappedLine.runs,
              lineBlockSize,
              baselineMeasureContext,
              baselineMetrics,
            )
          : lineBlockSize * APPROXIMATE_BASELINE_RATIO,
        paragraphIndex,
        isFirstLineOfParagraph: isFirst,
        isLastLineOfParagraph: isLast,
        listPrefix,
        paragraphIndent: indentForLine,
        listIndent,
        textAlign,
        justifySlack: computeJustifySlack(
          textAlign,
          lineInlineSize + indentForLine,
          alignAvailableWidth + indentForLine,
          isLast,
        ),
        spacingAbove,
        isTruncated: false,
        pmStart,
        pmEnd,
        blockStart: 0,
        inlineSize: lineInlineSize,
        blockSize: lineBlockSize,
        direction: 'ltr' as const,
      });
    }

    // In auto-width mode, stop after the first paragraph's first line —
    // single-line label semantics. The collectParagraphs walker already
    // emitted further paragraphs but we slice them off here.
    if (options.autoResize === 'auto-width' && lines.length >= 1) {
      lines = lines.slice(0, 1);
      lines[0]!.isLastLineOfParagraph = true;
      lines[0]!.justifySlack = 0;
      break;
    }
  }

  // Assign absolute block-axis offset now that spacingAbove is known.
  let cursorBlock = 0;
  for (const line of lines) {
    cursorBlock += line.spacingAbove;
    line.blockStart = cursorBlock;
    cursorBlock += line.blockSize;
  }

  // Compute the available-width function used by truncation's ellipsizer —
  // matches alignment's slot width.
  const lineAvailWidth = (line: LayoutLine): number => {
    const widthFromBox = isFinite(wrapWidth) ? wrapWidth : line.inlineSize;
    return Math.max(0, widthFromBox - line.listIndent - line.paragraphIndent);
  };

  const truncationResult = applyTruncation(
    lines,
    options,
    lineAvailWidth,
    environment,
  );
  lines = truncationResult.lines;
  lines = applyVerticalAlign(lines, options);

  // Final bounding metrics for callers that project text geometry.
  const totalBlockSize =
    lines.length === 0
      ? 0
      : lines[lines.length - 1]!.blockStart +
        lines[lines.length - 1]!.blockSize;
  const maxLineInlineSize = lines.reduce(
    (max, l) => Math.max(max, l.inlineSize + l.paragraphIndent + l.listIndent),
    0,
  );

  return {
    lines,
    truncated: truncationResult.truncated,
    writingMode: 'horizontal-tb' as const,
    inlineSize: maxLineInlineSize,
    blockSize: totalBlockSize,
  };
}

function resolveLineBaseline(
  runs: readonly LayoutLine['runs'][number][],
  lineBlockSize: number,
  context: TextMeasureContext,
  cache: Map<
    string,
    { readonly ascent: number; readonly descent: number } | null
  >,
): number {
  let baseline: number | null = null;

  for (const run of runs) {
    const font = buildCanvasFontString(run);
    let cached = cache.get(font);
    if (cached === undefined) {
      context.font = font;
      const metrics = context.measureText('Hg');
      const ascent =
        metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent;
      const descent =
        metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent;
      cached =
        ascent !== undefined &&
        descent !== undefined &&
        Number.isFinite(ascent) &&
        Number.isFinite(descent) &&
        ascent >= 0 &&
        descent >= 0 &&
        ascent + descent > 0
          ? { ascent, descent }
          : null;
      cache.set(font, cached);
    }
    if (!cached) continue;
    const runBaseline =
      cached.ascent + (run.blockSize - cached.ascent - cached.descent) / 2;
    baseline = Math.max(baseline ?? Number.NEGATIVE_INFINITY, runBaseline);
  }

  return baseline ?? lineBlockSize * APPROXIMATE_BASELINE_RATIO;
}

function defaultEmptyLineHeight(
  paragraph: Block,
  emptyDocumentStyle?: LayoutOptions['emptyDocumentStyle'],
): number {
  // An empty paragraph still needs a caret-tall line. Honour the first run's
  // marks if present, otherwise fall back to DEFAULT_FONT_SIZE * APPROXIMATE_LINE_HEIGHT_RATIO.
  const first = (paragraph.content ?? [])[0];
  if (first && first.type === 'text') {
    const marks = Object.fromEntries(
      (first.marks ?? []).map((m) => [m.type, m.attrs?.value]),
    );
    const fontSize = (marks.fontSize as number) ?? DEFAULT_FONT_SIZE;
    return resolveLineHeight(
      marks.lineHeight as LineHeightValue | undefined,
      fontSize,
    );
  }
  if (emptyDocumentStyle) {
    return resolveLineHeight(
      emptyDocumentStyle.lineHeight,
      emptyDocumentStyle.fontSize,
    );
  }
  return DEFAULT_FONT_SIZE * APPROXIMATE_LINE_HEIGHT_RATIO;
}

/**
 * Compute the horizontal X offset at which a line's first non-prefix glyph
 * should be placed within the text box, given its alignment. Used by the
 * renderer at emit time — keeps the layout pure and lets the renderer apply
 * transforms in a single pass.
 */
export function lineStartX(line: LayoutLine, boxWidth: number): number {
  const baseX = line.listIndent + line.paragraphIndent;
  if (line.textAlign === 'left' || line.textAlign === 'justify') return baseX;
  const availableWidth = isFinite(boxWidth)
    ? boxWidth - line.listIndent - line.paragraphIndent
    : line.inlineSize;
  return (
    baseX +
    computeAlignmentOffset(line.textAlign, line.inlineSize, availableWidth)
  );
}
