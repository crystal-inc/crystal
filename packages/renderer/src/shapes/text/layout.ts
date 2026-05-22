import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import type {
  LayoutLine,
  LayoutOptions,
  LayoutResult,
  LineHeightValue,
  TextAlign,
} from './types';
import { resolveLineHeight } from './measure';
import { wrapRunsIntoLines } from './wrap';
import { computeAlignmentOffset, computeJustifySlack } from './align';
import { applyTruncation } from './truncate';
import { applyVerticalAlign } from './verticalAlign';
import { collectParagraphs, type Block } from './layoutInternals/collectParagraphs';
import { computeListInfo } from './layoutInternals/computeListInfo';
import { extractRuns } from './layoutInternals/extractRuns';

export type { LayoutOptions, LayoutResult, LayoutLine, LayoutRun } from './types';

/**
 * Walk a PM doc tree, group text-runs into lines respecting paragraph attrs,
 * list nesting, and the autoResize mode's wrapping rules. Returns measured
 * lines with absolute y positions ready for PIXI emission.
 */
export function layoutTextDoc(fragment: Y.XmlFragment, options: LayoutOptions): LayoutResult {
  const json = yXmlFragmentToProsemirrorJSON(fragment) as Block;

  // The autoResize mode decides whether we wrap and against what width.
  // `auto-height` and `fixed` wrap at boxWidth; `auto-width` and `auto-both`
  // render single-line / no-wrap. In `auto-width` we additionally stop after
  // the first paragraph's first line — the mode means "label-style single
  // line", so multi-paragraph content gets clipped to its first visible line.
  const shouldWrap = options.autoResize === 'fixed' || options.autoResize === 'auto-height';
  const wrapWidth = shouldWrap ? options.boxWidth : Number.POSITIVE_INFINITY;

  const paragraphs = collectParagraphs(json);

  let lines: LayoutLine[] = [];
  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const { block, ancestors, paragraphIndex, isFirstParagraphInListItem, pmContentStart } =
      paragraphs[pIdx]!;
    const unwrappedRuns = extractRuns(block, pmContentStart);

    const listInfo = computeListInfo(ancestors);
    const paragraphSpacing = Number(block.attrs?.paragraphSpacing ?? 0);
    const paragraphIndent = Number(block.attrs?.paragraphIndent ?? 0);
    const textAlign = ((block.attrs?.textAlign as TextAlign | undefined) ?? 'left') as TextAlign;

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
    const wrapped = wrapRunsIntoLines(unwrappedRuns, availableWidth);

    for (let lineIdx = 0; lineIdx < wrapped.length; lineIdx++) {
      const wrappedLine = wrapped[lineIdx]!;
      const isFirst = lineIdx === 0;
      const isLast = lineIdx === wrapped.length - 1;
      const lineWidth = wrappedLine.runs.reduce((sum, r) => sum + r.width, 0);
      const lineHeight = wrappedLine.runs.reduce(
        (max, r) => Math.max(max, r.height),
        wrappedLine.runs.length === 0 ? defaultEmptyLineHeight(block) : 0,
      );

      const indentForLine = isFirst ? paragraphIndent : 0;
      const alignAvailableWidth = isFinite(availableWidth)
        ? availableWidth - indentForLine
        : availableWidth;

      // List prefix only on the first line of the list_item's first
      // paragraph — wrapped continuation lines are flush with the list's
      // hanging indent (already baked into listIndent).
      const listPrefix =
        listInfo && isFirst && isFirstParagraphInListItem ? listInfo.prefix : null;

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
        wrappedLine.runs.length > 0 ? wrappedLine.runs[0]!.pmStart : pmContentStart;
      const pmEnd =
        wrappedLine.runs.length > 0 ? wrappedLine.runs.at(-1)!.pmEnd : pmContentStart;

      lines.push({
        runs: wrappedLine.runs,
        width: lineWidth,
        height: lineHeight,
        baseline: lineHeight * 0.8,
        paragraphIndex,
        isFirstLineOfParagraph: isFirst,
        isLastLineOfParagraph: isLast,
        listPrefix,
        paragraphIndent: indentForLine,
        listIndent,
        textAlign,
        justifySlack: computeJustifySlack(
          textAlign,
          lineWidth + indentForLine,
          alignAvailableWidth + indentForLine,
          isLast,
        ),
        spacingAbove,
        y: 0,
        isTruncated: false,
        pmStart,
        pmEnd,
        blockStart: 0,
        inlineSize: lineWidth,
        blockSize: lineHeight,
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

  // Assign absolute y now that spacingAbove is known.
  let cursorY = 0;
  for (const line of lines) {
    cursorY += line.spacingAbove;
    line.y = cursorY;
    line.blockStart = cursorY;
    cursorY += line.height;
  }

  // Compute the available-width function used by truncation's ellipsizer —
  // matches alignment's slot width.
  const lineAvailWidth = (line: LayoutLine): number => {
    const widthFromBox = isFinite(wrapWidth) ? wrapWidth : line.width;
    return Math.max(0, widthFromBox - line.listIndent - line.paragraphIndent);
  };

  const truncationResult = applyTruncation(lines, options, lineAvailWidth);
  lines = truncationResult.lines;
  lines = applyVerticalAlign(lines, options);

  // Final bounding metrics for the caller (TextShape may use these for
  // auto-* mode size syncing).
  const totalHeight =
    lines.length === 0 ? 0 : lines[lines.length - 1]!.y + lines[lines.length - 1]!.height;
  const maxLineWidth = lines.reduce(
    (max, l) => Math.max(max, l.width + l.paragraphIndent + l.listIndent),
    0,
  );

  return {
    lines,
    width: maxLineWidth,
    height: totalHeight,
    truncated: truncationResult.truncated,
    writingMode: 'horizontal-tb' as const,
    inlineSize: maxLineWidth,
    blockSize: totalHeight,
  };
}

function defaultEmptyLineHeight(paragraph: Block): number {
  // An empty paragraph still needs a caret-tall line. Honour the first run's
  // marks if present, otherwise fall back to 16px * 1.2.
  const first = (paragraph.content ?? [])[0];
  if (first && first.type === 'text') {
    const marks = Object.fromEntries((first.marks ?? []).map((m) => [m.type, m.attrs?.value]));
    const fontSize = (marks.fontSize as number) ?? 16;
    return resolveLineHeight(marks.lineHeight as LineHeightValue | undefined, fontSize);
  }
  return 16 * 1.2;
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
    : line.width;
  return baseX + computeAlignmentOffset(line.textAlign, line.width, availableWidth);
}
