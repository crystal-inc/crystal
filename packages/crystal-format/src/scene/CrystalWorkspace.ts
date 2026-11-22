import type { SceneGraph, SceneGraphLike } from '@repo/engine/scene';
import type { PageCanvasBackground, ValueSourceWorkspace, WorkspaceDoc, WorkspaceSceneView } from '@repo/workspace';

export interface CrystalWorkspacePage {
  readonly id: string;
  readonly name: string;
  readonly canvasBackground: PageCanvasBackground | null;
  readonly sceneGraph: SceneGraphLike & Pick<SceneGraph, 'subscribeAll' | 'createChangeReader'>;
}

/** Live design data available to the format on both full workspaces and hosted views. */
export interface CrystalWorkspace extends
  WorkspaceSceneView<CrystalWorkspacePage>,
  Pick<WorkspaceDoc, 'tokenStore' | 'programs' | 'createNodePageLookup' | 'subscribePages'> {
  /** A view can certify an observed snapshot only after all storage observers have published. */
  readonly hasUnpublishedChanges?: boolean;
  /** Identity shared with other replicas at this exact state, when the view can prove it. */
  getRevision(): string | undefined;
}

export type WritableCrystalWorkspace =
  CrystalWorkspace &
  ValueSourceWorkspace<CrystalWorkspacePage> &
  Pick<WorkspaceDoc, 'atomic' | 'addPage' | 'removePage' | 'reorderPages' | 'renamePage'>;
