import type { LayoutLine, LayoutOptions } from './types';

/**
 * In `autoResize === 'fixed'`, the text box has a defined height and the
 * content may not fill it — `verticalAlign` decides where the unused slack
 * goes (`top` = at the bottom, `middle` = split, `bottom` = at the top).
 *
 * In all other autoResize modes, the box hugs its content vertically so there
 * is no slack to distribute — verticalAlign is ignored.
 */
export function applyVerticalAlign(lines: LayoutLine[], options: LayoutOptions): LayoutLine[] {
  if (options.autoResize !== 'fixed') return lines;
  if (lines.length === 0) return lines;

  const contentHeight = computeContentHeight(lines);
  const slack = options.boxHeight - contentHeight;
  if (slack <= 0) return lines;

  let offset = 0;
  if (options.verticalAlign === 'middle') offset = slack / 2;
  else if (options.verticalAlign === 'bottom') offset = slack;

  if (offset === 0) return lines;
  return lines.map((line) => ({ ...line, blockStart: line.blockStart + offset }));
}

function computeContentHeight(lines: LayoutLine[]): number {
  if (lines.length === 0) return 0;
  const last = lines[lines.length - 1]!;
  return last.blockStart + last.blockSize;
}
