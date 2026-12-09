import type { LayoutLine } from './types';

/**
 * Compute the horizontal start-offset for a line given its textAlign and the
 * available width. Returns the X coordinate of the first glyph relative to the
 * paragraph's content box (NOT including paragraphIndent / listIndent — those
 * are handled by the caller).
 *
 * For `justify`, the start is always 0 — slack is distributed by
 * {@link computeJustifySlack} which writes into `line.justifySlack`.
 */
export function computeAlignmentOffset(
  align: LayoutLine['textAlign'],
  lineContentWidth: number,
  availableWidth: number,
): number {
  if (!isFinite(availableWidth)) return 0;
  if (align === 'center')
    return Math.max(0, (availableWidth - lineContentWidth) / 2);
  if (align === 'right') return Math.max(0, availableWidth - lineContentWidth);
  return 0;
}

/**
 * For `justify` lines, the slack is `availableWidth - lineContentWidth` and
 * gets distributed between glyphs at render time. The last line of each
 * paragraph and any single-line paragraph stays left-aligned — industry
 * standard (CSS, Word, Pages).
 *
 * Returns `0` when the line shouldn't be justified or `availableWidth` is
 * infinite (auto-width / auto-both modes have no width constraint, so there's
 * nothing to distribute against).
 */
export function computeJustifySlack(
  align: LayoutLine['textAlign'],
  lineContentWidth: number,
  availableWidth: number,
  isLastLineOfParagraph: boolean,
): number {
  if (align !== 'justify') return 0;
  if (!isFinite(availableWidth)) return 0;
  if (isLastLineOfParagraph) return 0;
  const slack = availableWidth - lineContentWidth;
  return slack > 0 ? slack : 0;
}
