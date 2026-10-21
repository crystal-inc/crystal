/**
 * Per-page wrapper: owns the page's `nodes: Y.Map` slice + the bound
 * SceneGraph. Lifecycle hooks (ValueSourceIndex + ComponentRegistry) are
 * merged and attached from WorkspaceDoc.
 */

import * as Y from 'yjs';
import type { NodeLifecycleHooks } from '@repo/engine/scene';
import { SceneGraph } from '@repo/engine/scene';
import {
  NODES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_PARENT_ID,
  transact,
} from '@repo/engine/scene';
import {
  PAGE_CANVAS_BACKGROUND,
  PAGE_EMPTY_CANVAS_INTRO_PENDING,
} from './pageKeys';
import {
  parsePageCanvasBackground,
  type PageCanvasBackground,
} from './pageCanvasBackground';

export const EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN = Symbol(
  'empty-canvas-intro-reconcile',
);

export class WorkspacePage {
  readonly id: string;
  readonly sceneGraph: SceneGraph;
  private readonly yPage: Y.Map<unknown>;
  private readonly yNodesMap: Y.Map<Y.Map<unknown>>;
  private readonly ydoc: Y.Doc;
  private readonly registerAtomicRollback: (callback: () => void) => void;
  private readonly restoreEmptyCanvasIntro = () => {
    if (this.emptyCanvasIntroPending || this.yNodes.size > 0) return;
    transact(this.ydoc, EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN, () => {
      this.yPage.set(PAGE_EMPTY_CANVAS_INTRO_PENDING, true);
    });
  };
  private readonly consumeEmptyCanvasIntro = () => {
    if (!this.emptyCanvasIntroPending || this.yNodes.size === 0) return;
    this.registerAtomicRollback(this.restoreEmptyCanvasIntro);
    transact(this.ydoc, EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN, () => {
      this.yPage.delete(PAGE_EMPTY_CANVAS_INTRO_PENDING);
    });
  };

  constructor(
    ydoc: Y.Doc,
    yPage: Y.Map<unknown>,
    origin: unknown,
    registerAtomicRollback: (callback: () => void) => void,
  ) {
    this.ydoc = ydoc;
    this.yPage = yPage;
    this.registerAtomicRollback = registerAtomicRollback;
    this.id = yPage.get(SYS_ID) as string;
    let yNodes = yPage.get(NODES) as Y.Map<Y.Map<unknown>> | undefined;
    if (!yNodes) {
      yNodes = new Y.Map<Y.Map<unknown>>();
      yPage.set(NODES, yNodes);
    }
    this.yNodesMap = yNodes;
    this.sceneGraph = new SceneGraph(ydoc, yNodes, origin);
    // Fallback for hydrated or remote data that bypassed SceneGraph.addNode.
    yNodes.observe(this.consumeEmptyCanvasIntro);
    this.consumeEmptyCanvasIntro();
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

  /** The page's own canvas background, or `null` to use the reader's default. */
  get canvasBackground(): PageCanvasBackground | null {
    return parsePageCanvasBackground(this.yPage.get(PAGE_CANVAS_BACKGROUND));
  }

  /** True only until this newly-created page receives its first node. */
  get emptyCanvasIntroPending(): boolean {
    return this.yPage.get(PAGE_EMPTY_CANVAS_INTRO_PENDING) === true;
  }

  /** Backing Y.Map of nodes — the page's nodes, below the `pages` history root. */
  get yNodes(): Y.Map<Y.Map<unknown>> {
    return this.yNodesMap;
  }

  setHooks(hooks: NodeLifecycleHooks): void {
    this.sceneGraph.setHooks(hooks);
  }

  /** Tear down SceneGraph observers + listeners. Called from `WorkspaceDoc`
   *  when the page is removed or the doc itself is destroyed. */
  destroy(): void {
    this.yNodesMap.unobserve(this.consumeEmptyCanvasIntro);
    this.sceneGraph.destroy();
  }
}
