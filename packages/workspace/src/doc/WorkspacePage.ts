/**
 * Per-page wrapper: owns the page's `nodes: Y.Map` slice + the bound
 * SceneGraph. Lifecycle hooks (ValueSourceIndex + ComponentRegistry) are
 * merged and attached from WorkspaceDoc.
 */

import * as Y from 'yjs';
import type { NodeLifecycleHooks } from '@repo/engine/scene';
import { SceneGraph } from '@repo/engine/scene';
import { NODES, SYS_ID, SYS_INDEX, SYS_NAME, SYS_PARENT_ID } from '@repo/engine/scene';

export class WorkspacePage {
  readonly id: string;
  readonly sceneGraph: SceneGraph;
  private readonly yPage: Y.Map<unknown>;

  constructor(ydoc: Y.Doc, yPage: Y.Map<unknown>, origin: unknown) {
    this.yPage = yPage;
    this.id = yPage.get(SYS_ID) as string;
    let yNodes = yPage.get(NODES) as Y.Map<Y.Map<unknown>> | undefined;
    if (!yNodes) {
      yNodes = new Y.Map<Y.Map<unknown>>();
      yPage.set(NODES, yNodes);
    }
    this.sceneGraph = new SceneGraph(ydoc, yNodes, origin);
  }

  get name(): string {
    return (this.yPage.get(SYS_NAME) as string | undefined) ?? '';
  }

  get index(): string {
    return (this.yPage.get(SYS_INDEX) as string | undefined) ?? '';
  }

  /** Owning page-group id, or `null` for a root-level page. */
  get groupId(): string | null {
    return (this.yPage.get(SYS_PARENT_ID) as string | undefined) ?? null;
  }

  /** Backing Y.Map of nodes — used by WorkspaceDoc to add to UndoManager scope. */
  get yNodes(): Y.Map<Y.Map<unknown>> {
    return this.yPage.get(NODES) as Y.Map<Y.Map<unknown>>;
  }

  setHooks(hooks: NodeLifecycleHooks): void {
    this.sceneGraph.setHooks(hooks);
  }

  /** Tear down SceneGraph observers + listeners. Called from `WorkspaceDoc`
   *  when the page is removed or the doc itself is destroyed. */
  destroy(): void {
    this.sceneGraph.destroy();
  }
}
