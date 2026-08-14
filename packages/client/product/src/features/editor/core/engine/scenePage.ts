import type { SceneGraphLike } from '@repo/engine/scene';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';

/** Resolve the workspace page that owns an already-mounted scene graph. */
export function findScenePage(
  doc: WorkspaceDoc,
  graph: SceneGraphLike,
): WorkspacePage | undefined {
  return doc.getPages().find((page) => page.sceneGraph === graph);
}
