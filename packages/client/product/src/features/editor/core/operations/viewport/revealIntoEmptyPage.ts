import type { WorkspaceDoc } from '@repo/workspace';
import type { CanvasViewStatePorts } from '../../engine/canvasStateBinding';
import type { FocusNodesGeometrySource } from '../interactive/focusNodes';
import { zoomToNodes } from './zoomToNodes';

/**
 * Frame content that just arrived on the page the canvas shows, when that
 * page held nothing else: the first thing on an empty page should not land
 * off screen. Once a page holds anything, its camera is the user's, and new
 * content never moves it. `addedRootIds` are the page roots the arrival made;
 * answers whether the camera moved.
 */
export function revealIntoEmptyPage(
  doc: WorkspaceDoc,
  addedRootIds: readonly string[],
  ports: CanvasViewStatePorts,
  geometry?: FocusNodesGeometrySource | null,
): boolean {
  const pageId = ports.page.getState().activePageId;
  const graph = pageId ? doc.getPage(pageId)?.sceneGraph : undefined;
  if (!graph || addedRootIds.length === 0) return false;
  const added = new Set(addedRootIds);
  const roots = graph.getRootIds();
  if (roots.length === 0 || roots.some((id) => !added.has(id))) return false;
  return zoomToNodes(doc, roots, ports, geometry);
}
