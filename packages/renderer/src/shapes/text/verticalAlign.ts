import type { LayoutLine, LayoutOptions } from './types';
import type { TextComponent } from '@repo/engine/nodes';

/**
 * How far DOWN the block axis a text node's content starts inside its own box.
 *
 * In `autoResize === 'fixed'`, the text box has a defined height and the
 * content may not fill it — `verticalAlign` decides where the unused slack
 * goes (`top` = at the bottom, `middle` = split, `bottom` = at the top).
 *
 * In all other autoResize modes, the box hugs its content vertically so there
 * is no slack to distribute — verticalAlign is ignored.
 *
 * Stated once, and as a pure function of four numbers rather than of a
 * laid-out line list, because two callers need the SAME answer from two
 * different sources: {@link applyVerticalAlign} has the in-thread lines, and
 * the auto-layout baseline oracle has only the canonical metrics (a content
 * block size and a box height, with no lines at all). A second statement of
 * "where does the content start" is exactly the kind of duplicate authority
 * this file exists to prevent.
 */
export function verticalAlignBlockOffset(options: {
  readonly autoResize: TextComponent['autoResize'];
  readonly verticalAlign: LayoutOptions['verticalAlign'];
  readonly boxHeight: number;
  readonly contentBlockSize: number;
}): number {
  if (options.autoResize !== 'fixed') return 0;
  const slack = options.boxHeight - options.contentBlockSize;
  if (!(slack > 0)) return 0;
  if (options.verticalAlign === 'middle') return slack / 2;
  if (options.verticalAlign === 'bottom') return slack;
  return 0;
}

/** Shift laid-out lines by {@link verticalAlignBlockOffset}. */
export function applyVerticalAlign(
  lines: LayoutLine[],
  options: LayoutOptions,
): LayoutLine[] {
  if (lines.length === 0) return lines;

  const offset = verticalAlignBlockOffset({
    autoResize: options.autoResize,
    verticalAlign: options.verticalAlign,
    boxHeight: options.boxHeight,
    contentBlockSize: computeContentHeight(lines),
  });

  if (offset === 0) return lines;
  return lines.map((line) => ({
    ...line,
    blockStart: line.blockStart + offset,
  }));
}

function computeContentHeight(lines: LayoutLine[]): number {
  if (lines.length === 0) return 0;
  const last = lines[lines.length - 1]!;
  return last.blockStart + last.blockSize;
}
