import { nodeSceneTarget } from '@repo/engine/scene';
import {
  mainCanvasViewState,
  type CanvasViewStatePorts,
} from '@/features/editor/core/engine/canvasStateBinding';
import { playPrototype } from '@/features/editor/core/prototype/prototypePlayback';

/**
 * Select the screen `frameId` and play from it: Play starts the flow the
 * selection points at, and leaving the play gives this selection back.
 */
export function playPrototypeFlow(
  frameId: string,
  ports: CanvasViewStatePorts = mainCanvasViewState,
): boolean {
  ports.selection.getState().setSelection([nodeSceneTarget(frameId)]);
  return playPrototype();
}
