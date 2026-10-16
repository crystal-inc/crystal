/**
 * Pages manager: owns the live `pages: Map<id, WorkspacePage>`, the registry-
 * level page observer, the per-page shallow meta observers, and the page-list
 * listener fan-out. Split out of `WorkspaceDoc` so the lifecycle root stays a
 * thin composition layer while all page CRUD + reconciliation lives here.
 *
 * The manager takes injected collaborators (a `WorkspacePagesHost` — the owning
 * `WorkspaceDoc`, used as the transaction origin + for `WorkspacePage`
 * construction + the cross-page index hooks — plus a late-bound `yPages`
 * accessor because the registry Y.Map only exists after schema hydration).
 * Consistent with how `PluginDataStore` / `WorkspacePage` already take `this`.
 *
 * Undo scope is DUAL-PATH: initial pages are scoped via the `scope` array the
 * doc passes to `new Undo(...)` (the manager surfaces its `yNodes` list through
 * `yNodesList()`); runtime page-adds use `addToScope` after the doc hands the
 * created `Undo` back via `attachUndo`.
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
} from '@repo/engine/scene';
import { WorkspacePage } from './WorkspacePage';
import { clonePageInto } from './pageClone';
import {
  PAGE_CANVAS_BACKGROUND,
  PAGE_EMPTY_CANVAS_INTRO_PENDING,
} from './pageKeys';
import type { PageCanvasBackground } from './pageCanvasBackground';
import type { Undo } from '../undo/Undo';
import type { ValueSourceIndex } from '../indexes/ValueSourceIndex';
import type { ComponentRegistry } from '../indexes/ComponentRegistry';
import type { PluginDataStore } from '../plugin-data/PluginDataStore';

/**
 * The subset of `WorkspaceDoc` the pages manager depends on. The host is ALSO
 * the transaction origin (page CRUD writes go `transact(ydoc, host, …)`) and
 * the `WorkspacePage` origin — the manager passes it straight through so the
 * UndoManager's tracked-origin identity is preserved.
 */
export interface WorkspacePagesHost {
  readonly ydoc: Y.Doc;
  readonly valueSourceIndex: ValueSourceIndex;
  readonly componentRegistry: ComponentRegistry;
  readonly pluginData: PluginDataStore;
  registerAtomicRollback(callback: () => void): void;
}

export class WorkspacePages {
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
   * Must be `observe` (not `observeDeep`) on each yPage — using `observeDeep`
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
  private _undo: Undo | null = null;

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
   * recreating nested Y-types (Y.Map, Y.Array, Y.Text) — nested Y-types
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
   * Called on the init path BEFORE the doc builds the undo scope — so the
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

  /**
   * The `yNodes` maps of every currently-bootstrapped page. The doc splices
   * these into the `scope` array passed to `new Undo(...)` so initial pages are
   * tracked from the first transaction.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mirrors the doc's `scope: Y.AbstractType<any>[]` + `Undo.addToScope`
  yNodesList(): Y.AbstractType<any>[] {
    return [...this.pages.values()].map((page) => page.yNodes);
  }

  /**
   * Hand the created `Undo` to the manager AFTER `new Undo(...)`. From here on
   * the runtime page-add path (`reconcilePages` → `bootstrapPage`) can call
   * `undo.addToScope(page.yNodes)` — the truthy `if (this.undo)` branch.
   */
  attachUndo(undo: Undo): void {
    this._undo = undo;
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
    const page = new WorkspacePage(this.ydoc, yPage, this.host, (callback) =>
      this.host.registerAtomicRollback(callback),
    );
    this.pages.set(id, page);
    // Register the page's yNodes as an undo scope before any hooks run. For
    // the constructor path, `this._undo` isn't assigned yet — initial pages
    // are instead scoped via the `scope` array passed to `new Undo(...)`. For
    // `reconcilePages` (runtime page add), the UndoManager exists and accepts
    // scope additions mid-transaction per Yjs docs — this ensures node adds
    // in the same transaction that created the page are tracked.
    if (this._undo) this._undo.addToScope(page.yNodes);
    // Shallow observer: sys:name / sys:index changes on this yPage trigger a
    // page-list re-sort and listener fan-out. Must be `observe` (not
    // `observeDeep`) to avoid polluting SceneGraph's nested path semantics.
    const metaObserver = () => this.notifyPageListListeners();
    yPage.observe(metaObserver);
    this.pageMetaObservers.set(id, metaObserver);
    // Merge per-page hooks from both cross-page indexes.
    const valueSourceHooks = this.host.valueSourceIndex.createHooksForPage(
      id,
      () => page.sceneGraph,
    );
    const registryHooks = this.host.componentRegistry.createHooksForPage(
      id,
      () => page.sceneGraph,
    );
    let removedPluginTargets: string[] | undefined;
    const pluginDataHooks: NodeLifecycleHooks = {
      withBatch: (publish) => {
        const previous = removedPluginTargets;
        const removed: string[] = [];
        removedPluginTargets = removed;
        try {
          publish();
        } finally {
          removedPluginTargets = previous;
          // Clear before registry and scene subscribers see the deletion, in
          // one transaction rather than one queued transaction per node hook.
          this.host.pluginData.removeTargets(removed);
        }
      },
      onNodeRemoved: (nodeId) => {
        if (removedPluginTargets) removedPluginTargets.push(nodeId);
        else this.host.pluginData.removeTarget(nodeId);
      },
    };
    page.setHooks(
      mergeHooks(mergeHooks(valueSourceHooks, registryHooks), pluginDataHooks),
    );
    // Rebuild indexes against any pre-existing content (cold-loaded pages).
    this.host.valueSourceIndex.rebuildPage(id, page.sceneGraph);
    if (rebuildComponentRegistry) {
      this.host.componentRegistry.rebuildPage(id, page.sceneGraph);
    }
  }

  private notifyPageListListeners(): void {
    // Invalidate sort cache — rename or reorder can change the order.
    this.sortedPagesCache.current = null;
    for (const cb of [...this.pageListListeners]) cb();
  }

  private reconcilePages(yPages: Y.Map<Y.Map<unknown>>): void {
    const liveIds = new Set([...yPages.keys()]);
    for (const id of this.pages.keys()) {
      if (!liveIds.has(id)) {
        this.host.valueSourceIndex.removePage(id);
        this.host.componentRegistry.removePage(id);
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

function mergeHooks(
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
    onComponentChanged: (id, key) => {
      a.onComponentChanged?.(id, key);
      b.onComponentChanged?.(id, key);
    },
    onNodeReparented: (id, previousParentId, parentId) => {
      a.onNodeReparented?.(id, previousParentId, parentId);
      b.onNodeReparented?.(id, previousParentId, parentId);
    },
  };
}
