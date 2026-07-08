import type { LayoutResult } from './types';

/**
 * First-line text baseline offset from the box top (px), or `undefined` when the
 * layout has no lines. A line's `blockStart` is its absolute block-axis offset
 * within the laid-out doc (after paragraph-spacing + vertical-align) and
 * `baseline` is the baseline distance from that line's top, so their sum is where
 * the first glyph run's baseline sits relative to the text node's box.
 *
 * Single source of truth for "where does this text's first baseline sit" —
 * consumed by auto-layout's `baseline` cross-align (via `AutoLayoutSystem`) and
 * exposed on `TextShape.getFirstBaselineOffset()`.
 */
export function firstLineBaselineOffset(layout: LayoutResult): number | undefined {
  const first = layout.lines[0];
  if (!first) return undefined;
  return first.blockStart + first.baseline;
}
