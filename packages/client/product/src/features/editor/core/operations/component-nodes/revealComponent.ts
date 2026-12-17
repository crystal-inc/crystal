import type { WorkspaceDoc } from '@repo/workspace';
import {
  mainCanvasViewState,
  type CanvasViewStatePorts,
} from '@/features/editor/core/engine/canvasStateBinding';
import { revealNode } from '../viewport/revealNode';

/**
 * Go to a component: open the page holding its main component, frame it and
 * select it. False when it is gone.
 */
export function revealComponent(
  doc: WorkspaceDoc,
  componentSetId: string,
  ports: CanvasViewStatePorts = mainCanvasViewState,
): boolean {
  return revealNode(doc, componentSetId, ports);
}
