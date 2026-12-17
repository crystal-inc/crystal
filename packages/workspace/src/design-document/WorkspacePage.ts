/**
 * Per-page wrapper: the page's record (name, strip order, group, canvas
 * background, first-use state) + the bound SceneGraph. Lifecycle hooks
 * (ValueSourceIndex + ComponentRegistry) are merged and attached from
 * WorkspaceDoc.
 *
 * Storage-agnostic: the record comes through a {@link WorkspacePageRecord};
 * a Yjs page map (`yjsPageRecord`) or a compact `page` entity
 * (`compact/CompactWorkspacePages.ts`).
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
  PAGE_DARK_CANVAS_COLOR,
  PAGE_EMPTY_CANVAS_INTRO_PENDING,
  PAGE_ROLE,
} from './pageKeys';
import { parsePageRole, type PageRole } from './pageRole';
import {
  parsePageCanvasBackground,
  parsePageCanvasColor,
  type PageCanvasBackground,
} from './pageCanvasBackground';

export const EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN = Symbol(
  'empty-canvas-intro-reconcile',
);

/** What a page reads and writes of its own record, whatever stores it. */
export interface WorkspacePageRecord {
  readonly id: string;
  readonly name: string;
  readonly index: string;
  readonly groupId: string | null;
  /** A page property other than the strip fields (raw stored value). */
  read(key: string): unknown;
  /** Write one page property (`undefined` removes it) under `origin`. */
  write(key: string, value: unknown, origin: unknown): void;
  /** The page's graph holds at least one node record. */
  hasNodes(graph: SceneGraph): boolean;
  /**
   * Notified after this client changed the page's node set. A received change
   * is not reported: its writer consumes the intro and sends that removal.
   */
  observeNodes(graph: SceneGraph, callback: () => void): () => void;
  /** The Yjs node map, for a Yjs-backed page only. */
  readonly yNodes?: Y.Map<Y.Map<unknown>>;
}

/** Builds a page's graph on first use (a lazily loaded compact page). */
export type WorkspacePageGraphSource =
  | SceneGraph
  | {
      readonly load: () => SceneGraph;
      /** Runs once, right after the graph was built (index binding). */
      readonly onLoaded?: (page: WorkspacePage) => void;
    };

export class WorkspacePage {
  readonly id: string;
  private graph: SceneGraph | null = null;
  private readonly graphSource: WorkspacePageGraphSource;
  private readonly record: WorkspacePageRecord;
  private readonly registerAtomicRollback: (callback: () => void) => void;
  private stopObservingNodes: (() => void) | null = null;
  private destroyed = false;
  private readonly restoreEmptyCanvasIntro = () => {
    if (this.emptyCanvasIntroPending || this.record.hasNodes(this.sceneGraph))
      return;
    this.record.write(
      PAGE_EMPTY_CANVAS_INTRO_PENDING,
      true,
      EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN,
    );
  };
  private readonly consumeEmptyCanvasIntro = () => {
    if (!this.emptyCanvasIntroPending || !this.record.hasNodes(this.sceneGraph))
      return;
    this.registerAtomicRollback(this.restoreEmptyCanvasIntro);
    this.record.write(
      PAGE_EMPTY_CANVAS_INTRO_PENDING,
      undefined,
      EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN,
    );
  };

  /** A Yjs-backed page over its `pages` entry. */
  static fromYjs(
    ydoc: Y.Doc,
    yPage: Y.Map<unknown>,
    origin: unknown,
    registerAtomicRollback: (callback: () => void) => void,
  ): WorkspacePage {
    let yNodes = yPage.get(NODES) as Y.Map<Y.Map<unknown>> | undefined;
    if (!yNodes) {
      yNodes = new Y.Map<Y.Map<unknown>>();
      yPage.set(NODES, yNodes);
    }
    const nodes = yNodes;
    const record: WorkspacePageRecord = {
      id: yPage.get(SYS_ID) as string,
      get name() {
        return (yPage.get(SYS_NAME) as string | undefined) ?? '';
      },
      get index() {
        return (yPage.get(SYS_INDEX) as string | undefined) ?? '';
      },
      get groupId() {
        return (yPage.get(SYS_PARENT_ID) as string | undefined) ?? null;
      },
      read: (key) => yPage.get(key),
      write: (key, value, writeOrigin) =>
        transact(ydoc, writeOrigin, () => {
          if (value === undefined) yPage.delete(key);
          else yPage.set(key, value);
        }),
      hasNodes: () => nodes.size > 0,
      observeNodes: (_graph, callback) => {
        const local = (event: Y.YMapEvent<Y.Map<unknown>>) => {
          if (event.transaction.local) callback();
        };
        nodes.observe(local);
        return () => nodes.unobserve(local);
      },
      yNodes: nodes,
    };
    return new WorkspacePage(
      record,
      new SceneGraph(ydoc, nodes, origin),
      registerAtomicRollback,
    );
  }

  constructor(
    record: WorkspacePageRecord,
    graph: WorkspacePageGraphSource,
    registerAtomicRollback: (callback: () => void) => void,
  ) {
    this.record = record;
    this.id = record.id;
    this.graphSource = graph;
    this.registerAtomicRollback = registerAtomicRollback;
    if (graph instanceof SceneGraph) this.attachGraph(graph);
  }

  /** The page's graph; a lazily loaded page builds it on first access. */
  get sceneGraph(): SceneGraph {
    if (this.graph) return this.graph;
    if (this.destroyed)
      throw new Error(`WorkspacePage ${this.id} is destroyed`);
    const source = this.graphSource as Exclude<
      WorkspacePageGraphSource,
      SceneGraph
    >;
    this.attachGraph(source.load());
    source.onLoaded?.(this);
    return this.graph!;
  }

  /** Whether the graph exists yet (always, except for a lazy page). */
  get isSceneGraphLoaded(): boolean {
    return this.graph !== null;
  }

  private attachGraph(graph: SceneGraph): void {
    this.graph = graph;
    // Fallback for hydrated data and local writes that bypassed SceneGraph.addNode.
    this.stopObservingNodes = this.record.observeNodes(
      graph,
      this.consumeEmptyCanvasIntro,
    );
    this.consumeEmptyCanvasIntro();
  }

  get name(): string {
    return this.record.name;
  }

  get index(): string {
    return this.record.index;
  }

  /** Owning page-group id, or `null` for a root-level page. */
  get groupId(): string | null {
    return this.record.groupId;
  }

  /** The page's light colour and shared pattern, or `null` for the reader's defaults. */
  get canvasBackground(): PageCanvasBackground | null {
    return parsePageCanvasBackground(this.record.read(PAGE_CANVAS_BACKGROUND));
  }

  /** The page's explicit dark-theme colour, independent of the shared pattern. */
  get darkCanvasColor(): string | null {
    return parsePageCanvasColor(this.record.read(PAGE_DARK_CANVAS_COLOR));
  }

  /** What the page is for, or `null` for an ordinary page. */
  get role(): PageRole | null {
    return parsePageRole(this.record.read(PAGE_ROLE));
  }

  /** True only until this newly-created page receives its first node. */
  get emptyCanvasIntroPending(): boolean {
    return this.record.read(PAGE_EMPTY_CANVAS_INTRO_PENDING) === true;
  }

  /** Backing Y.Map of nodes: Yjs-backed pages only. */
  get yNodes(): Y.Map<Y.Map<unknown>> {
    if (!this.record.yNodes)
      throw new Error('WorkspacePage.yNodes: this page is not stored in Yjs');
    return this.record.yNodes;
  }

  setHooks(hooks: NodeLifecycleHooks): void {
    this.sceneGraph.setHooks(hooks);
  }

  /** Tear down SceneGraph observers + listeners. Called from `WorkspaceDoc`
   *  when the page is removed or the doc itself is destroyed. */
  destroy(): void {
    this.destroyed = true;
    this.stopObservingNodes?.();
    this.stopObservingNodes = null;
    this.graph?.destroy();
  }
}
