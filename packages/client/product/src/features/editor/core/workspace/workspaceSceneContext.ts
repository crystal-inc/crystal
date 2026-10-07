import type { SceneGraph, WorkspaceDoc, WorkspacePage } from '@repo/workspace';

/** Captured canonical target carried through a queued workspace operation. */
export interface WorkspaceSceneContext {
  readonly doc: WorkspaceDoc;
  readonly page: WorkspacePage;
  readonly graph: SceneGraph;
}
