/**
 * Per-page wrapper: owns the page's `nodes: Y.Map` slice + the bound
 * SceneGraph. Lifecycle hooks (BindingIndex + ComponentRegistry) are
 * merged and attached from WorkspaceDoc.
 */

import * as Y from 'yjs';
import type { NodeLifecycleHooks } from '@repo/engine/workspace';
import { SceneGraph } from './SceneGraph';

const NODES = 'nodes';
const SYS_ID = 'sys:id';
const SYS_NAME = 'sys:name';
const SYS_INDEX = 'sys:index';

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

  /** Backing Y.Map of nodes — used by WorkspaceDoc to add to UndoManager scope. */
  get yNodes(): Y.Map<Y.Map<unknown>> {
    return this.yPage.get(NODES) as Y.Map<Y.Map<unknown>>;
  }

  setHooks(hooks: NodeLifecycleHooks): void {
    this.sceneGraph.setHooks(hooks);
  }
}
