import type { WorkspaceDoc } from '@repo/workspace';
import type { CanvasViewStatePorts } from '../../engine/canvasStateBinding';
import { revealOpeningView } from './frameOpeningView';

/**
 * Frame content that just arrived on the page the canvas shows, when that
 * page held nothing else: the first thing on an empty page should not land
 * off screen. Once a page holds anything, its camera is the user's, and new
 * content never moves it. `addedRootIds` are the page roots the arrival made.
 * Framed as opening the page would frame it (`revealOpeningView`).
 */
export function revealIntoEmptyPage(
  doc: WorkspaceDoc,
  addedRootIds: readonly string[],
  ports: CanvasViewStatePorts,
): void {
  const pageId = ports.page.getState().activePageId;
  const graph = pageId ? doc.getPage(pageId)?.sceneGraph : undefined;
  if (!graph || addedRootIds.length === 0) return;
  const added = new Set(addedRootIds);
  const roots = graph.getRootIds();
  if (roots.length === 0 || roots.some((id) => !added.has(id))) return;
  revealOpeningView(ports, graph);
}
