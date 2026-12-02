import type { SceneGraphLike } from '@repo/engine/scene';
import type { WorkspaceDoc } from './WorkspaceDoc';

export interface WorkspaceScenePage {
  readonly id: string;
  readonly sceneGraph: SceneGraphLike;
}

export interface WorkspaceSceneView<Page extends WorkspaceScenePage = WorkspaceScenePage> {
  getPage(id: string): Page | undefined;
  getPages(): readonly Page[];
}

/** The live document capabilities used to settle authored values inside a write. */
export type ValueSourceWorkspace<Page extends WorkspaceScenePage = WorkspaceScenePage> =
  WorkspaceSceneView<Page> &
  Pick<WorkspaceDoc, 'componentIndex' | 'componentRegistry' | 'valueSourceIndex' | 'propertySourceDiagnostics' | 'tokenStore' | 'tokenThemeStore'>;
