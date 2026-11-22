import type { SceneGraphLike } from '@repo/engine/scene';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';

/** Resolve the workspace page that owns an already-mounted scene graph. */
export function findScenePage(
  doc: WorkspaceDoc | null | undefined,
  graph: SceneGraphLike | null,
): WorkspacePage | undefined {
  return doc?.getPageBySceneGraph(graph);
}

/** Prefer the explicit active page, then fall back to the mounted scene. */
export function resolveScenePageId(
  doc: WorkspaceDoc,
  graph: SceneGraphLike,
  activePageId: string | null,
): string | undefined {
  return (
    (activePageId && doc.getPage(activePageId)?.id) ??
    findScenePage(doc, graph)?.id
  );
}
