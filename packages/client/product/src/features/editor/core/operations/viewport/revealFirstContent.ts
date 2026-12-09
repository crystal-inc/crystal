import type { WorkspaceDoc } from '@repo/workspace';
import type { CanvasViewStatePorts } from '../../engine/canvasStateBinding';
import { revealOpeningView } from './frameOpeningView';

/**
 * The one rule for when an arrival moves the camera: content that lands on an
 * empty page the canvas shows is framed as opening that page would frame it
 * (`revealOpeningView`), so the first thing on a page never lands off screen.
 * Once a page holds anything, its camera is the user's and nothing moves it.
 *
 * Called as a write begins; call what it returns once the write landed.
 */
export function revealFirstContent(
  doc: WorkspaceDoc,
  ports: CanvasViewStatePorts,
): () => void {
  const pageId = ports.page.getState().activePageId;
  const page = pageId ? doc.getPage(pageId) : undefined;
  if (
    !pageId ||
    !page?.isSceneGraphLoaded ||
    page.sceneGraph.getRootIds().length > 0
  )
    return () => {};
  return () => {
    if (ports.page.getState().activePageId !== pageId) return;
    const graph = doc.getPage(pageId)?.sceneGraph;
    if (graph && graph.getRootIds().length > 0) revealOpeningView(ports, graph);
  };
}
