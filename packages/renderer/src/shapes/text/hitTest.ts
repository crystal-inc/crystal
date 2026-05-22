import type { LayoutResult } from './types';
import { locatePmPosAtInline } from './caretPosition';
import { physicalToLogical } from './logicalToPhysical';

export interface HostRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ScreenPosToPMPosOptions {
  screenX: number;
  screenY: number;
  layout: LayoutResult;
  hostRect: HostRect;
  /** CSS transform scale on the host (viewport zoom). */
  scale: number;
}

export function screenPosToPMPos(opts: ScreenPosToPMPosOptions): number {
  const { screenX, screenY, layout, hostRect } = opts;
  const safeScale = opts.scale > 0 ? opts.scale : 1;

  const physicalX = (screenX - hostRect.left) / safeScale;
  const physicalY = (screenY - hostRect.top) / safeScale;

  const logical = physicalToLogical({
    x: physicalX,
    y: physicalY,
    writingMode: layout.writingMode,
    containerInlineSize: layout.inlineSize,
  });
  const localInline = logical.inlineStart;
  const localBlock = logical.blockStart;

  if (layout.lines.length === 0) return 0;

  // Find line by block-axis. Clamp to first/last when outside.
  let lineIndex = -1;
  let belowAllLines = false;
  for (let i = 0; i < layout.lines.length; i++) {
    const line = layout.lines[i]!;
    if (localBlock < line.blockStart + line.blockSize) {
      lineIndex = i;
      break;
    }
  }
  if (lineIndex < 0) {
    lineIndex = layout.lines.length - 1;
    belowAllLines = true;
  }

  const line = layout.lines[lineIndex]!;

  // When the click is past the end of the laid-out content, snap to the
  // last line's trailing position — clicking in the empty space below the
  // text places the caret at the document end (typical text-editor UX).
  if (belowAllLines) return line.pmEnd;

  return locatePmPosAtInline({
    line,
    targetInlineStart: localInline,
    containerInlineSize: layout.inlineSize,
  });
}
