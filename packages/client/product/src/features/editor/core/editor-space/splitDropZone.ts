import type { EditorPaneLayout } from './editorPaneLayout';
import { splitPaneGeometry } from './workSurfacePanes';

/** A rectangle in window (client) coordinates. */
export interface ClientRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Which pane a page released over the work area would open in. */
export interface SplitDropZone {
  readonly pane: 'main' | 'side';
  /** That pane's rectangle in window coordinates — where it will be. */
  readonly rect: ClientRect;
}

/**
 * Where a page dragged out of the strip would open if released here: the
 * leading half of the work area offers MAIN, the trailing half the SIDE pane,
 * each answered with the rectangle that pane will have — or `null` when the
 * pointer is not over the work area.
 *
 * The answer IS the pane the page would land in (the same nesting and shares
 * the split will use), so the preview drawn from it and the split that follows
 * the drop are one rectangle rather than two that merely agree.
 */
export function resolveSplitDropZone(
  pointer: { readonly x: number; readonly y: number },
  workArea: ClientRect,
  layout: EditorPaneLayout | undefined,
  inset: number,
): SplitDropZone | null {
  if (workArea.width <= 0 || workArea.height <= 0) return null;
  const inside =
    pointer.x >= workArea.x &&
    pointer.x <= workArea.x + workArea.width &&
    pointer.y >= workArea.y &&
    pointer.y <= workArea.y + workArea.height;
  if (!inside) return null;
  const geometry = splitPaneGeometry(
    workArea.width,
    workArea.height,
    layout ? { ...layout, maximizedPaneId: null } : undefined,
    inset,
  );
  const pane = pointer.x < workArea.x + workArea.width / 2 ? 'main' : 'side';
  const box = geometry[pane];
  if (box.width <= 0 || box.height <= 0) return null;
  return {
    pane,
    rect: {
      x: workArea.x + box.left,
      y: workArea.y + box.top,
      width: box.width,
      height: box.height,
    },
  };
}
