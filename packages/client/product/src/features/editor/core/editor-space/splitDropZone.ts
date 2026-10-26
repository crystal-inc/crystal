import type { EditorPaneLayout } from './editorPaneLayout';
import { splitPaneGeometry, type MainPaneSide } from './workSurfacePanes';

/** A rectangle in window (client) coordinates. */
export interface ClientRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The half of the work area a view released here would take. */
export interface SplitDropZone {
  readonly side: MainPaneSide;
  /** That half's pane in window coordinates — where the view will be. */
  readonly rect: ClientRect;
}

/**
 * Where a view dragged out of the strip would land if released here: the
 * LEFT or RIGHT half of the work area, answered with the rectangle the view
 * will have once split — or `null` when the pointer is not over the work area.
 *
 * The rectangle is read from the split geometry itself (`mainSide` says which
 * pane is Main's today), so the preview and the split that follows the drop
 * are one rectangle rather than two that merely agree.
 */
export function resolveSplitDropZone(
  pointer: { readonly x: number; readonly y: number },
  workArea: ClientRect,
  layout: EditorPaneLayout | undefined,
  inset: number,
  mainSide: MainPaneSide = 'left',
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
    mainSide,
  );
  const side: MainPaneSide =
    pointer.x < workArea.x + workArea.width / 2 ? 'left' : 'right';
  const box = side === mainSide ? geometry.main : geometry.side;
  if (box.width <= 0 || box.height <= 0) return null;
  return {
    side,
    rect: {
      x: workArea.x + box.left,
      y: workArea.y + box.top,
      width: box.width,
      height: box.height,
    },
  };
}
