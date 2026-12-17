import type { SceneGraph, SceneGraphLike } from '@repo/engine/scene';
import type {
  PageCanvasBackground,
  PageRole,
  ValueSourceWorkspace,
  WorkspaceDoc,
  WorkspaceSceneView,
} from '@repo/workspace';

export interface CrystalWorkspacePage {
  readonly id: string;
  readonly name: string;
  /** What the page is for; a view that does not know reads every page as ordinary. */
  readonly role?: PageRole | null;
  readonly canvasBackground: PageCanvasBackground | null;
  readonly sceneGraph: SceneGraphLike &
    Pick<SceneGraph, 'subscribeAll' | 'createChangeReader'>;
}

/** Live design data available to the format on both full workspaces and hosted views. */
export interface CrystalWorkspace
  extends
    WorkspaceSceneView<CrystalWorkspacePage>,
    Pick<WorkspaceDoc, 'tokenStore' | 'programs' | 'subscribePages'> {
  createNodePageLookup: WorkspaceDoc['createNodePageLookup'];
  /** A view can certify an observed snapshot only after all storage observers have published. */
  readonly hasUnpublishedChanges?: boolean;
  /** Identity shared with other replicas at this exact state, when the view can prove it. */
  getRevision(): string | undefined;
}

export type WritableCrystalWorkspace = CrystalWorkspace &
  ValueSourceWorkspace<CrystalWorkspacePage> &
  Partial<Pick<WorkspaceDoc, 'backend'>> &
  Pick<
    WorkspaceDoc,
    'atomic' | 'addPage' | 'removePage' | 'reorderPages' | 'renamePage'
  >;
