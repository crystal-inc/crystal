import type { WorkspaceDoc } from '@repo/workspace';
import type { CanvasViewStatePorts } from '../engine/canvasStateBinding';
import { revealOpeningView } from '../operations/viewport/frameOpeningView';
import { subscribeWorkspaceCanonicalActivity } from './workspaceCanonicalActivity';

/**
 * When an agent's write puts the first content on the empty page a canvas
 * shows, frame it as opening that page would (`revealOpeningView`), as an
 * Insert on an empty page does (`revealIntoEmptyPage`). The page was empty
 * when the write began, so everything on it is the write's.
 * Only live writes: opening a file or catching up after a reconnect never
 * moves the camera. Returns the release.
 */
export function revealAgentFirstContent(
  document: WorkspaceDoc,
  ports: CanvasViewStatePorts,
): () => void {
  /** Commits that began while the shown page was empty, by generation. */
  const empty = new Map<number, string>();
  return subscribeWorkspaceCanonicalActivity(
    document,
    (activity) => {
      if (activity.author?.kind !== 'agent' || activity.delivery !== 'live')
        return;
      if (activity.phase === 'before') {
        const pageId = ports.page.getState().activePageId;
        const page = pageId ? document.getPage(pageId) : undefined;
        if (
          pageId &&
          page?.isSceneGraphLoaded &&
          page.sceneGraph.getRootIds().length === 0
        )
          empty.set(activity.generation, pageId);
        return;
      }
      const pageId = empty.get(activity.generation);
      empty.delete(activity.generation);
      if (activity.phase !== 'applied' || !pageId) return;
      if (ports.page.getState().activePageId !== pageId) return;
      const graph = document.getPage(pageId)?.sceneGraph;
      if (graph && graph.getRootIds().length > 0)
        revealOpeningView(ports, graph);
    },
    'after-presentation',
  );
}
