import type { CanvasViewStatePorts } from '../engine/canvasStateBinding';

interface CanvasGeometry {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Reconcile the surface's coordinate system without navigating the scene. */
export function createCanvasGeometryPublisher(
  state: Pick<CanvasViewStatePorts, 'viewport' | 'viewportSize'>,
  preserveScreenPosition: boolean,
) {
  const initial = state.viewportSize.getState();
  let previous =
    initial.width > 0 && initial.height > 0
      ? { x: initial.originX, y: initial.originY }
      : null;
  return (rect: CanvasGeometry, rebase = preserveScreenPosition): void => {
    // The first mount establishes the camera's reference, rather than moving it.
    if (rebase && previous) {
      state.viewport
        .getState()
        .rebaseOrigin(previous.x - rect.x, previous.y - rect.y);
    }
    previous = { x: rect.x, y: rect.y };
    state.viewportSize.getState().setOrigin(rect.x, rect.y);
    state.viewportSize.getState().setSize(rect.width, rect.height);
  };
}
