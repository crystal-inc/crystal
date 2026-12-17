/**
 * Pages manager: owns the live `pages: Map<id, WorkspacePage>`, the registry-
 * level page observer, the per-page shallow meta observers, and the page-list
 * listener fan-out. Split out of `WorkspaceDoc` so the lifecycle root stays a
 * thin composition layer while all page CRUD + reconciliation lives here.
 *
 * The manager takes injected collaborators (a `WorkspacePagesHost` (the owning
 * `WorkspaceDoc`, used as the transaction origin + for `WorkspacePage`
 * construction + the cross-page index hooks) plus a late-bound `yPages`
 * accessor because the registry Y.Map only exists after schema hydration).
 * Consistent with how `PluginDataStore` / `WorkspacePage` already take `this`.

 */

import * as Y from 'yjs';
import { createCacheScope } from '@repo/shared';
import {
  transact,
  indexAfter,
  NODES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_VERSION,
  type NodeLifecycleHooks,
  type SceneChangeSourceClassifier,
} from '@repo/engine/scene';
import { WorkspacePage } from './WorkspacePage';
import { beginPageClone, clonePageInto } from './pageClone';
import { writeInSlices, type WriteSlices } from '../operations/writeInSlices';
import {
  PAGE_CANVAS_BACKGROUND,
  PAGE_DARK_CANVAS_COLOR,
  PAGE_EMPTY_CANVAS_INTRO_PENDING,
  PAGE_ROLE,
} from './pageKeys';
import type { PageRole } from './pageRole';
import type { PageCanvasBackground } from './pageCanvasBackground';
import type { ValueSourceIndex } from '../indexes/ValueSourceIndex';
import type { ComponentRegistry } from '../indexes/ComponentRegistry';
import type { NodePageIndex } from '../indexes/NodePageIndex';
import type { PluginDataStore } from '../plugin-data/PluginDataStore';

/**
 * The subset of `WorkspaceDoc` the pages manager depends on. The host is ALSO
 * the transaction origin (page CRUD writes go `transact(ydoc, host, …)`) and
 * the `WorkspacePage` origin: the manager passes it straight through so the
 * history's tracked-origin identity is preserved.
 */
export interface WorkspacePagesHost {
  readonly ydoc: Y.Doc;
  readonly valueSourceIndex: ValueSourceIndex;
  readonly componentRegistry: ComponentRegistry;
  /** Node id → Yjs pages; compact pages answer through their own document. */
  readonly nodePageIndex: NodePageIndex;
  readonly pluginData: PluginDataStore;
  registerAtomicRollback(callback: () => void): void;
  /** The document's change-source classifier, installed on every page graph. */
  readonly classifyChangeSource: SceneChangeSourceClassifier;
}

/** The page registry `WorkspaceDoc` delegates to (Yjs or compact storage). */
export interface WorkspacePageRegistry {
  getPages(): readonly WorkspacePage[];
  getPage(id: string): WorkspacePage | undefined;
  addPage(name: string, index?: string, id?: string, role?: PageRole): string;
  setPageCanvasBackground(
    id: string,
    background: PageCanvasBackground | null,
  ): void;
  setPageDarkCanvasColor(id: string, color: string | null): void;
  renamePage(id: string, name: string): void;
  reorderPages(newOrder: readonly string[]): void;
  duplicatePage(
    id: string,
    newName?: string,
    index?: string,
    groupId?: string | null,
  ): string;
  /**
   * `duplicatePage` written over several transactions, `slices.budgetMs` each,
   * yielding between them. Inside one action it stays one undo step; the copy
   * equals what `duplicatePage` writes.
   */
  duplicatePageInSlices(
    id: string,
    slices: WriteSlices,
    newName?: string,
    index?: string,
    groupId?: string | null,
  ): Promise<string>;
  subscribePageList(cb: () => void): () => void;
  bootstrapInitial(): void;
  isPageObserverAttached(): boolean;
  teardown(
    attempt: (cleanup: () => void | Promise<void>) => Promise<void>,
  ): Promise<void>;
}

/**
 * Attach the cross-page indexes to one page: merged lifecycle hooks
 * (value sources, component registry, plugin-data cleanup, plus the storage's
 * own `storageHooks`) and a rebuild against the page's existing content.
 */
export function bindPageIndexes(
  host: Pick<
    WorkspacePagesHost,
    | 'valueSourceIndex'
    | 'componentRegistry'
    | 'pluginData'
    | 'classifyChangeSource'
  >,
  page: WorkspacePage,
  rebuildComponentRegistry: boolean,
  storageHooks: NodeLifecycleHooks = {},
): void {
  page.sceneGraph.setChangeSourceClassifier(host.classifyChangeSource);
  page.sceneGraph.setComponentSources({
    pageId: page.id,
    resolveComponentSet: (reference) =>
      host.componentRegistry.resolveComponentSet(reference),
  });
  const valueSourceHooks = host.valueSourceIndex.createHooksForPage(
    page.id,
    () => page.sceneGraph,
  );
  const registryHooks = host.componentRegistry.createHooksForPage(
    page.id,
    () => page.sceneGraph,
  );
  const pluginDataHooks: NodeLifecycleHooks = {
    onNodeRemoved: (nodeId) => host.pluginData.removeTarget(nodeId),
  };
  page.setHooks(
    mergeHooks(
      mergeHooks(mergeHooks(valueSourceHooks, registryHooks), pluginDataHooks),
      storageHooks,
    ),
  );
  // Rebuild indexes against any pre-existing content (cold-loaded pages).
  host.valueSourceIndex.rebuildPage(page.id, page.sceneGraph);
  if (rebuildComponentRegistry)
    host.componentRegistry.rebuildPage(page.id, page.sceneGraph);
}

export class WorkspacePages implements WorkspacePageRegistry {
  private readonly host: WorkspacePagesHost;
  private readonly ydoc: Y.Doc;
  private readonly getYPages: () => Y.Map<Y.Map<unknown>>;
  private get yPages(): Y.Map<Y.Map<unknown>> {
    return this.getYPages();
  }

  private readonly pages = new Map<string, WorkspacePage>();
  private pageObserver: (() => void) | null = null;
  /**
   * Per-page shallow observers for metadata changes (name, order, first-use
   * state). Attached in `bootstrapPage`, detached in `reconcilePages` when a
   * page is removed.
   * Must be `observe` (not `observeDeep`) on each yPage, using `observeDeep`
   * on the yPages registry poisons the SceneGraph's `yNodes.observeDeep` by
   * turning its event paths into absolute paths (Yjs quirk: when an ancestor
   * is observeDeep, inner observers receive paths relative to the ancestor
   * instead of relative to themselves).
   */
  private readonly pageMetaObservers = new Map<string, () => void>();
  private readonly cacheScope = createCacheScope();
  private readonly sortedPagesCache = this.cacheScope.slot<
    readonly WorkspacePage[] | null
  >(null);
  private readonly pageListListeners = new Set<() => void>();

  constructor(
    host: WorkspacePagesHost,
    getYPages: () => Y.Map<Y.Map<unknown>>,
  ) {
    this.host = host;
    this.ydoc = host.ydoc;
    this.getYPages = getYPages;
  }

  // --- Reads ---

  getPages(): readonly WorkspacePage[] {
    if (this.sortedPagesCache.current) return this.sortedPagesCache.current;
    const sorted = [...this.pages.values()].sort((a, b) =>
      a.index < b.index ? -1 : a.index > b.index ? 1 : 0,
    );
    this.sortedPagesCache.current = sorted;
    return sorted;
  }

  getPage(id: string): WorkspacePage | undefined {
    return this.pages.get(id);
  }

  // --- CRUD ---

  addPage(
    name: string,
    index?: string,
    id: string = `page-${crypto.randomUUID()}`,
    role?: PageRole,
  ): string {
    if (this.yPages.has(id))
      throw new Error(`[WorkspacePages] page "${id}" already exists`);
    transact(this.ydoc, this.host, () => {
      const yPage = new Y.Map<unknown>();
      yPage.set(SYS_ID, id);
      yPage.set(SYS_NAME, name);
      yPage.set(SYS_INDEX, index ?? indexAfter(this.lastPageIndex()));
      yPage.set(SYS_VERSION, 1);
      yPage.set(PAGE_EMPTY_CANVAS_INTRO_PENDING, true);
      if (role) yPage.set(PAGE_ROLE, role);
      yPage.set(NODES, new Y.Map<Y.Map<unknown>>());
      this.yPages.set(id, yPage);
    });
    return id;
  }

  removePage(id: string): void {
    transact(this.ydoc, this.host, () => {
      this.yPages.delete(id);
    });
  }

  setPageCanvasBackground(
    id: string,
    background: PageCanvasBackground | null,
  ): void {
    transact(this.ydoc, this.host, () => {
      const yPage = this.yPages.get(id);
      if (!yPage) return;
      if (background === null) yPage.delete(PAGE_CANVAS_BACKGROUND);
      else
        yPage.set(PAGE_CANVAS_BACKGROUND, {
          color: background.color,
          pattern: background.pattern,
        });
    });
  }

  setPageDarkCanvasColor(id: string, color: string | null): void {
    transact(this.ydoc, this.host, () => {
      const yPage = this.yPages.get(id);
      if (!yPage) return;
      if (color === null) yPage.delete(PAGE_DARK_CANVAS_COLOR);
      else yPage.set(PAGE_DARK_CANVAS_COLOR, color);
    });
  }

  renamePage(id: string, name: string): void {
    transact(this.ydoc, this.host, () => {
      const yPage = this.yPages.get(id);
      yPage?.set(SYS_NAME, name);
    });
  }

  /**
   * Reassign fractional `SYS_INDEX` values for each page in the given order.
   * Pages not present in `newOrder` keep their existing index. Mirrors
   * `SceneGraph.reorderChildren`.
   */
  reorderPages(newOrder: readonly string[]): void {
    transact(this.ydoc, this.host, () => {
      const yPages = this.yPages;
      let prev: string | null = null;
      for (const id of newOrder) {
        const yPage = yPages.get(id);
        if (!yPage) continue;
        const next = indexAfter(prev);
        yPage.set(SYS_INDEX, next);
        prev = next;
      }
    });
  }

  /**
   * Deep-clone a page with fresh node ids. Walks every entry in the source
   * page's `yNodes` and rebuilds each node Y.Map by copying primitives and
   * recreating nested Y-types (Y.Map, Y.Array, Y.Text): nested Y-types
   * cannot be attached to two parents.
   *
   * Node ids are regenerated via `crypto.randomUUID()` and `SYS_PARENT_ID`
   * plus any cross-node references (`componentSet.defaultVariantId`,
   * `instance.componentSetId` / `variantId`) are remapped through the
   * `oldId → newId` map so the new page's hierarchy is self-contained.
   *
   * Returns the new page id.
   */
  duplicatePage(
    id: string,
    newName?: string,
    index?: string,
    groupId: string | null = null,
  ): string {
    const newPageId = `page-${crypto.randomUUID()}`;
    transact(this.ydoc, this.host, () => {
      clonePageInto({
        yPages: this.yPages,
        sourceId: id,
        newPageId,
        newName,
        index: index ?? indexAfter(this.lastPageIndex()),
        groupId,
      });
    });
    return newPageId;
  }

  async duplicatePageInSlices(
    id: string,
    slices: WriteSlices,
    newName?: string,
    index?: string,
    groupId: string | null = null,
  ): Promise<string> {
    const newPageId = `page-${crypto.randomUUID()}`;
    let writer: ReturnType<typeof beginPageClone> = null;
    transact(this.ydoc, this.host, () => {
      writer = beginPageClone({
        yPages: this.yPages,
        sourceId: id,
        newPageId,
        newName,
        index: index ?? indexAfter(this.lastPageIndex()),
        groupId,
      });
    });
    const nodes = writer as ReturnType<typeof beginPageClone>;
    if (nodes)
      await writeInSlices(
        {
          ...slices,
          write: (slice) => transact(this.ydoc, this.host, slice),
        },
        (more) => nodes.writeSlice(more),
      );
    return newPageId;
  }

  /**
   * Subscribe to page-list changes (add/remove/rename). Fires after the
   * internal reconcile has processed the Y.Doc event, so
   * `getPages()` already reflects the new state.
   */
  subscribePageList(cb: () => void): () => void {
    this.pageListListeners.add(cb);
    return () => this.pageListListeners.delete(cb);
  }

  // --- Lifecycle seams (called by WorkspaceDoc.initializeRuntime) ---

  /**
   * Bootstrap every existing yPage + attach the registry-level page observer.
   * Called on the init path BEFORE the doc builds the undo scope, so the
   * `if (this.undo)` guard in `bootstrapPage` is a NO-OP here (undo is still
   * unattached); initial pages are scoped via the doc's `scope` array instead.
   */
  bootstrapInitial(): void {
    this.yPages.forEach((yPage, id) => {
      this.bootstrapPage(id, yPage, false);
    });
    this.host.componentRegistry.rebuildPages(
      [...this.pages.values()].map((page) => ({
        pageId: page.id,
        graph: page.sceneGraph,
      })),
    );

    // Observe page add/remove at the registry level ONLY. Per-page name/index
    // changes are observed via shallow `observe` on each individual yPage.
    this.pageObserver = () => {
      this.reconcilePages(this.yPages);
      this.notifyPageListListeners();
    };
    this.yPages.observe(this.pageObserver);
  }

  /** Whether the registry-level page observer is currently attached. */
  isPageObserverAttached(): boolean {
    return this.pageObserver !== null;
  }

  /**
   * Tear down the page observers + pages. Unobserves the registry-level
   * `pageObserver` first, then each per-page meta observer, in the same order
   * as the previous in-doc teardown. `attempt` is the doc's per-cleanup error
   * collector so a single throw doesn't abort the rest.
   */
  async teardown(
    attempt: (cleanup: () => void | Promise<void>) => Promise<void>,
  ): Promise<void> {
    await attempt(() => {
      if (this.pageObserver) this.yPages.unobserve(this.pageObserver);
    });
    this.pageObserver = null;
    for (const [id, observer] of this.pageMetaObservers) {
      await attempt(() => this.yPages.get(id)?.unobserve(observer));
    }
    this.pageMetaObservers.clear();
    for (const page of this.pages.values()) await attempt(() => page.destroy());
    this.pages.clear();
    this.pageListListeners.clear();
    this.cacheScope.dispose();
  }

  // --- Internals ---

  private bootstrapPage(
    id: string,
    yPage: Y.Map<unknown>,
    rebuildComponentRegistry = true,
  ): void {
    const page = WorkspacePage.fromYjs(
      this.ydoc,
      yPage,
      this.host,
      (callback) => this.host.registerAtomicRollback(callback),
    );
    this.pages.set(id, page);
    // Shallow observer: sys:name / sys:index changes on this yPage trigger a
    // page-list re-sort and listener fan-out. Must be `observe` (not
    // `observeDeep`) to avoid polluting SceneGraph's nested path semantics.
    const metaObserver = () => this.notifyPageListListeners();
    yPage.observe(metaObserver);
    this.pageMetaObservers.set(id, metaObserver);
    bindPageIndexes(
      this.host,
      page,
      rebuildComponentRegistry,
      this.host.nodePageIndex.createHooksForPage(id),
    );
    this.host.nodePageIndex.addPage(page);
  }

  private notifyPageListListeners(): void {
    // Invalidate sort cache: rename or reorder can change the order.
    this.sortedPagesCache.current = null;
    for (const cb of [...this.pageListListeners]) cb();
  }

  private reconcilePages(yPages: Y.Map<Y.Map<unknown>>): void {
    const liveIds = new Set([...yPages.keys()]);
    for (const id of this.pages.keys()) {
      if (!liveIds.has(id)) {
        this.host.valueSourceIndex.removePage(id);
        this.host.componentRegistry.removePage(id);
        this.host.nodePageIndex.removePage(id);
        const observer = this.pageMetaObservers.get(id);
        if (observer) {
          // The yPage is already detached; unobserve is a no-op but safe.
          this.pageMetaObservers.delete(id);
        }
        this.pages.get(id)!.destroy();
        this.pages.delete(id);
      }
    }
    yPages.forEach((yPage, id) => {
      if (!this.pages.has(id)) {
        this.bootstrapPage(id, yPage);
      }
    });
    this.sortedPagesCache.current = null;
  }

  private lastPageIndex(): string | null {
    const pages = this.getPages();
    return pages.length > 0 ? pages[pages.length - 1]!.index || null : null;
  }
}

export function mergeHooks(
  a: NodeLifecycleHooks,
  b: NodeLifecycleHooks,
): NodeLifecycleHooks {
  return {
    withBatch: (publish) => {
      const publishB = () => {
        if (b.withBatch) b.withBatch(publish);
        else publish();
      };
      if (a.withBatch) a.withBatch(publishB);
      else publishB();
    },
    onNodeAdded: (node) => {
      a.onNodeAdded?.(node);
      b.onNodeAdded?.(node);
    },
    onNodeRemoved: (id, node) => {
      a.onNodeRemoved?.(id, node);
      b.onNodeRemoved?.(id, node);
    },
    onNodeMetadataChanged: (id) => {
      // A failing first index must not hide metadata from the second one.
      try {
        a.onNodeMetadataChanged?.(id);
      } finally {
        b.onNodeMetadataChanged?.(id);
      }
    },
    onComponentChanged: (...args) => {
      a.onComponentChanged?.(...args);
      b.onComponentChanged?.(...args);
    },
    onNodeReparented: (id, previousParentId, parentId) => {
      a.onNodeReparented?.(id, previousParentId, parentId);
      b.onNodeReparented?.(id, previousParentId, parentId);
    },
  };
}
