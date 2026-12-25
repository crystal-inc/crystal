import { getFramingBounds } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { focusBounds } from '../interactive/focusBounds';
import {
  focusNodes,
  type FocusNodesGeometrySource,
} from '../interactive/focusNodes';
import type { CanvasViewStatePorts } from '../../engine/canvasStateBinding';
import { showMainCanvas } from '../../workspace/currentMainCanvasSession';

/**
 * Reveal the first matching node's page and frame the requested nodes on that page.
 *
 * With the canvas's `geometry`, the frame fits what the canvas DRAWS: auto layout
 * and instances settle their geometry privately, so a node's stored box can be a
 * fraction of what is on screen. The stored boxes are the fallback when that view
 * cannot answer (another page's canvas, text still being measured).
 */
export function zoomToNodes(
  doc: WorkspaceDoc,
  ids: readonly string[],
  ports: CanvasViewStatePorts,
  geometry?: FocusNodesGeometrySource | null,
): boolean {
  const nodePages = doc.createNodePageLookup();
  const owners = new Set(ids.flatMap((id) => nodePages(id)));
  const [only] = owners;
  const page =
    owners.size > 1
      ? doc.getPages().find((candidate) => owners.has(candidate.id))
      : only === undefined
        ? undefined
        : doc.getPage(only);
  // A node kept on an internal page (a library) is not somewhere a user goes.
  if (!page || !doc.getUserPages().includes(page)) return false;
  const present = ids.filter((id) => page.sceneGraph.getNode(id) !== undefined);
  const bounds = getFramingBounds(page.sceneGraph, present);
  if (!bounds) return false;
  showMainCanvas();
  const active = ports.page.getState();
  if (active.activePageId !== page.id) active.setActivePageId(page.id);
  if (
    geometry &&
    ports.scene.getState().graph === page.sceneGraph &&
    focusNodes(present, ports, geometry)
  ) {
    return true;
  }
  focusBounds(bounds, ports);
  return true;
}
