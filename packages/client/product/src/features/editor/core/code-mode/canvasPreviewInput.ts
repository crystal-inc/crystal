import type { Point } from '@repo/engine/geometry';
import type { CanvasSession } from '../workspace/canvasSession';
import { getCanvasViewPresentation } from '../engine/canvasViewPresentation';

/** Only the current read-only presentation may forward input to the native canvas. */
export function canvasPreviewInput(session: CanvasSession) {
  const pointing = () =>
    session.binding.isCurrent() &&
    getCanvasViewPresentation(session.binding.state.selection)
      ? session.getEngine()?.pointing
      : undefined;
  const cancelClick = () =>
    session.getEngine()?.pointing?.cancelClickSequence();
  cancelClick();
  return {
    select(point: Point, additive: boolean, primary = false) {
      pointing()?.select(point, additive, primary);
    },
    cancelClick,
    hover(point: Point | null, primary = false) {
      pointing()?.hover(point, primary);
    },
    clear() {
      pointing()?.clear();
    },
  };
}
