import type { ViewportState } from '@repo/engine/geometry';
import type { CanvasVisibleRect } from '@/features/editor/core/stores/canvasViewportSize';

/**
 * E2E viewport preconditions are local to the canvas, and the renderer surface
 * spans the whole window, so a precondition's pan carries the offset the
 * surrounding editor chrome leaves the canvas at.
 *
 * That offset is read off the RESERVED canvas, never off the visible one. The
 * two differ by whatever is docked beside the canvas at this instant, and a
 * precondition composed against the visible canvas is therefore a different
 * camera depending on which panels a previous case happened to leave open — the
 * scene lands one work space further right on the second prepare of a session
 * than on the first, with nothing in the request to say so. A precondition is a
 * starting condition, and a starting condition may not depend on history.
 *
 * Opening a space after the fact still does nothing to the camera, which is the
 * product's own behaviour: a docked panel covers part of the canvas, it does
 * not move what is drawn on it.
 */
export function surfaceViewportForReservedCanvas(
  viewport: Readonly<ViewportState>,
  reserved: Readonly<CanvasVisibleRect>,
): ViewportState {
  return {
    x: viewport.x + reserved.x,
    y: viewport.y + reserved.y,
    scale: viewport.scale,
  };
}
