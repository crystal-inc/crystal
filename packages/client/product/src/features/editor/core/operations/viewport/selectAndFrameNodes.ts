import { nodeSceneTargets } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import type { CanvasViewStatePorts } from '../../engine/canvasStateBinding';
import type { FocusNodesGeometrySource } from '../interactive/focusNodes';
import { zoomToNodes } from './zoomToNodes';

/**
 * Select layers and frame them all: open the page holding the first that still
 * exists, select every requested layer on it, and fit the camera to their union
 * as the canvas draws it (see `zoomToNodes`).
 * Layers that are gone are skipped. Answers false, changing nothing, when none remain.
 */
export function selectAndFrameNodes(
  doc: WorkspaceDoc,
  ids: readonly string[],
  ports: CanvasViewStatePorts,
  geometry?: FocusNodesGeometrySource | null,
): boolean {
  if (!zoomToNodes(doc, ids, ports, geometry)) return false;
  const page = doc.getPage(ports.page.getState().activePageId ?? '');
  const present = ids.filter((id) => page?.sceneGraph.getNode(id));
  ports.selection.getState().setSelection(nodeSceneTargets(present));
  return true;
}
