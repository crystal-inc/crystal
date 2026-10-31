import { sceneTargetKey } from '@repo/engine/scene';
import type { Point } from '@repo/engine/geometry';
import type { CanvasSession } from '../workspace/canvasSession';
import { getCanvasViewPresentation } from '../engine/canvasViewPresentation';

/** Native canvas picking and selection state, with no document/agent context write capability. */
export function canvasPreviewInput(session: CanvasSession) {
  const cancelClick = () =>
    session.getEngine()?.pointing?.cancelClickSequence();
  cancelClick();
  const current = () =>
    session.binding.isCurrent()
      ? getCanvasViewPresentation(
          session.binding.state.selection,
        )?.selection.getState()
      : undefined;
  const resolve = (point: Point, primary: boolean) =>
    session.getEngine()?.pointing?.resolveTarget(point, primary) ?? null;
  return {
    select(point: Point, additive: boolean, primary = false) {
      const selection = current();
      if (!selection) return;
      const target =
        session
          .getEngine()
          ?.pointing?.resolveClickTarget(point, primary, additive) ?? null;
      if (target) {
        if (additive) selection.toggleSelect(target);
        else selection.select(target);
      } else if (!additive) selection.clearSelection();
    },
    cancelClick,
    hover(point: Point | null, primary = false) {
      const selection = current();
      if (!selection) return;
      const target = point ? resolve(point, primary) : null;
      const previous = selection.hoveredTarget;
      if (
        previous === target ||
        (previous &&
          target &&
          sceneTargetKey(previous) === sceneTargetKey(target))
      )
        return;
      selection.setHovered(target);
    },
    clear() {
      cancelClick();
      const selection = current();
      selection?.clearSelection();
      selection?.setHovered(null);
    },
  };
}
