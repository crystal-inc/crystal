import type { WorkspaceDoc } from '@repo/workspace';
import { nodeSceneTarget } from '@repo/engine/scene';
import {
  mainCanvasViewState,
  type CanvasViewStatePorts,
} from '@/features/editor/core/engine/canvasStateBinding';
import { zoomToNodes } from './zoomToNodes';

/**
 * Go to a node: open the page holding it, frame it and select it. False when
 * it is gone.
 */
export function revealNode(
  doc: WorkspaceDoc,
  nodeId: string,
  ports: CanvasViewStatePorts = mainCanvasViewState,
): boolean {
  if (!zoomToNodes(doc, [nodeId], ports)) return false;
  ports.selection.getState().setSelection([nodeSceneTarget(nodeId)]);
  return true;
}
