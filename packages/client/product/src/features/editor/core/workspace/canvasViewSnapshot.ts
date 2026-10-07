import type { ViewportState } from '@repo/engine/geometry';
import {
  captureSceneSelection,
  type SceneSelectionSnapshot,
} from '../selection/sceneSelection';
import type { CanvasSession } from './canvasSession';

/** Restorable UI state belongs to the view, independent of any loaded Page instance. */
export interface CanvasViewSnapshot {
  readonly camera: ViewportState;
  readonly selection: SceneSelectionSnapshot;
}
export function captureCanvasViewSnapshot(
  session: CanvasSession,
): CanvasViewSnapshot {
  const camera = session.binding.state.viewport.getState();
  return {
    camera: { x: camera.x, y: camera.y, scale: camera.scale },
    selection: captureSceneSelection(
      session.binding.state.selection.getState().selection,
    ),
  };
}
