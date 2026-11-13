import type { WorkspaceDoc } from '@repo/workspace';
import { nodeSceneTarget } from '@repo/engine/scene';
import {
  mainCanvasViewState,
  type CanvasViewStatePorts,
} from '@/features/editor/core/engine/canvasStateBinding';
import { zoomToNodes } from '../viewport/zoomToNodes';

/**
 * Go to a component: open the page holding its main component, frame it and
 * select it. False when it is gone.
 */
export function revealComponent(
  doc: WorkspaceDoc,
  componentSetId: string,
  ports: CanvasViewStatePorts = mainCanvasViewState,
): boolean {
  if (!zoomToNodes(doc, [componentSetId], ports)) return false;
  ports.selection.getState().setSelection([nodeSceneTarget(componentSetId)]);
  return true;
}
