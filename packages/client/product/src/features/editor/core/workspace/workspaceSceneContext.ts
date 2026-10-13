import type { SceneGeometryProjection } from '@repo/renderer';
import type { SelectionSnapshot } from './selectionSnapshot';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';

/** Captured canonical target carried through a queued workspace operation. */
export interface WorkspaceSceneContext {
  readonly doc: WorkspaceDoc;
  readonly page: WorkspacePage;
  readonly graph: SceneGraph;
  readonly geometryProjection?: SceneGeometryProjection;
  readonly captureSelection?: () => SelectionSnapshot;
}
