import {
  isLockedOnCanvas,
  nodeSceneTarget,
  type SceneGraph,
} from '@repo/engine/scene';
import { playPrototypeFlow } from '@/features/editor/core/operations/prototype/playPrototypeFlow';
import { useCanvasPorts } from './useCanvasState';
import { useSelectionActions } from './useSelection';

/** What the Start flag over a screen of `graph` does. */
export function usePrototypeFlowFlag(graph: SceneGraph) {
  const ports = useCanvasPorts();
  const { select } = useSelectionActions();
  return {
    /** As its name label: a locked screen is not picked on the canvas. */
    selectScreen(frameId: string) {
      if (!isLockedOnCanvas(graph, frameId)) select(nodeSceneTarget(frameId));
    },
    playFlow(frameId: string) {
      playPrototypeFlow(frameId, ports);
    },
  };
}
