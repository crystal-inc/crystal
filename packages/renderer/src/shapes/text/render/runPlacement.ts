/**
 * Single run-placement walk shared by the three TextShape consumers that
 * each emit something per-run on the inline axis: the fill glyphs
 * (`buildSprites`), the decoration / list-prefix overlay (`buildOverlay`),
 * and the stroke placements (`collectStrokeRunPlacements`).
 *
 * CORRECTNESS-CRITICAL: all three must walk the runs with byte-identical x
 * advance, or strokes / underlines land at a different x than the painted
 * glyphs. Before this helper the slack-per-gap math + the `runX` advance were
 * copy-pasted three times with comments asserting they must mirror each other;
 * this collapses them into one definition so drift is impossible.
 *
 * The justify-slack distribution splits the line's extra px evenly across
 * `(runs.length - 1)` gaps so the first run starts flush at `lineStartX` and
 * each subsequent run is nudged right. Single-run lines get no slack.
 */
import type { LayoutLine, LayoutResult, LayoutRun } from '../types';
import { logicalToPhysical } from '../logicalToPhysical';
import { lineStartX } from '../layout';

/**
 * Physical (screen-axis) rect for a layout line — the line's logical inline /
 * block extents resolved through `lineStartX` (alignment offset) and the
 * writing-mode rotation. Shared by the same three per-run consumers as
 * `forEachRunPlacement` (fill, overlay, stroke); each used to inline a
 * byte-identical copy of this block, and all three MUST agree or
 * strokes / underlines drift off the painted glyphs. The returned `.x` is what
 * `forEachRunPlacement` expects as its `lineStartX` argument.
 */
export function lineToPhysicalRect(
  line: LayoutLine,
  layout: LayoutResult,
  boxWidth: number,
): ReturnType<typeof logicalToPhysical> {
  return logicalToPhysical({
    inlineStart: lineStartX(line, boxWidth),
    blockStart: line.blockStart,
    inlineSize: line.inlineSize,
    blockSize: line.blockSize,
    writingMode: layout.writingMode,
    containerInlineSize: boxWidth,
  });
}

/**
 * Walk a line's runs, invoking `cb` with each run, its resolved inline-axis
 * x, and its within-line index. `lineStartX` is the line's leading edge on
 * the inline axis (the `x` returned by `logicalToPhysical` for the line rect)
 * — each consumer computes its own line rect and passes that `x` in.
 */
export function forEachRunPlacement(
  line: LayoutLine,
  lineStartX: number,
  cb: (run: LayoutRun, runX: number, runIndex: number) => void,
): void {
  const slackPerGap =
    line.justifySlack > 0 && line.runs.length > 1
      ? line.justifySlack / (line.runs.length - 1)
      : 0;

  let runX = lineStartX;
  for (let i = 0; i < line.runs.length; i++) {
    const run = line.runs[i]!;
    cb(run, runX, i);
    runX += run.inlineSize;
    if (i < line.runs.length - 1) runX += slackPerGap;
  }
}
