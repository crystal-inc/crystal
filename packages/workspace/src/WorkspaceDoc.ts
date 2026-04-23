/**
 * Top-level composition. Owns the Y.Doc for one workspace. Composes:
 *   - WorkspacePage per page (each wraps a SceneGraph)
 *   - VariableStore (sets/modes/collections/activeModes/setStatuses)
 *   - BindingIndex + ComponentRegistry (cross-page via per-page hooks)
 *   - Undo (Y.UndoManager with all relevant maps in scope)
 *   - Persistence (optional y-indexeddb binding)
 *
 * The `WorkspaceDoc` instance itself is passed as the default transaction
 * origin, so the UndoManager tracks all local writes. Writes that should
 * appear as a single named item in the undo stack go through
 * `labeledTransact(label, fn)` which carries a structured `LocalOrigin`.
 */

import * as Y from 'yjs';
import type { NodeLifecycleHooks } from './NodeLifecycleHooks';
import { VariableBindingIndex } from './BindingIndex';
import { ComponentRegistry } from './ComponentRegistry';
import { Persistence } from './Persistence';
import { Undo } from './Undo';
import { VariableStore } from './VariableStore';
import { WorkspacePage } from './WorkspacePage';
import { transact, type LocalOrigin } from './transact';
import { indexAfter } from './FractionalIndex';
import { NODES, SYS_ID, SYS_INDEX, SYS_NAME, SYS_VERSION } from './sceneKeys';

const META = 'meta';
const PAGES = 'pages';
const SETS = 'sets';
const MODES = 'modes';
const COLLECTIONS = 'collections';
const ACTIVE_MODES = 'activeModes';
const SET_STATUSES = 'setStatuses';
const META_WORKSPACE_ID = 'workspaceId';
const META_WORKSPACE_NAME = 'workspaceName';
const META_UPDATED_AT = 'updatedAt';
const META_CREATED_AT = 'createdAt';
const META_STORE_VERSION = 'storeVersion';
const META_BASE_FONT_SIZE = 'baseFontSize';

export interface WorkspaceDocOptions {
  workspaceId: string;
  workspaceName?: string;
}

const BOOTSTRAP_ORIGIN: LocalOrigin = { kind: 'bootstrap' };

export class WorkspaceDoc {
  readonly ydoc: Y.Doc;
  readonly bindingIndex: VariableBindingIndex;
  readonly componentRegistry: ComponentRegistry;
  readonly variableStore: VariableStore;

  private _undo: Undo | null = null;
  /** Y.UndoManager wrapper. Available after the constructor returns; during
   *  bootstrap (before the manager is built), reads throw. */
  get undo(): Undo {
    if (!this._undo) {
      throw new Error('WorkspaceDoc.undo accessed before initialization');
    }
    return this._undo;
  }

  private readonly pages = new Map<string, WorkspacePage>();
  private readonly pageObserver: () => void;
  private readonly yMeta: Y.Map<unknown>;
  private readonly yPages: Y.Map<Y.Map<unknown>>;
  private readonly workspaceId: string;
  private readonly workspaceName: string;
  private persistence?: Persistence;
  private destroyed = false;
  private sortedPagesCache: readonly WorkspacePage[] | null = null;
  private readonly pageListListeners = new Set<() => void>();

  constructor(opts: WorkspaceDocOptions) {
    this.ydoc = new Y.Doc();
    this.workspaceId = opts.workspaceId;
    this.workspaceName = opts.workspaceName ?? 'Untitled';

    // Initialize top-level maps (cold docs).
    const yMeta = this.ydoc.getMap<unknown>(META);
    const yPages = this.ydoc.getMap<Y.Map<unknown>>(PAGES);
    const ySets = this.ydoc.getMap<Y.Map<unknown>>(SETS);
    const yModes = this.ydoc.getMap<Y.Map<unknown>>(MODES);
    const yCollections = this.ydoc.getMap<Y.Map<unknown>>(COLLECTIONS);
    // Per-collection active mode selection and derived per-set status. Shared
    // across clients — matches Figma/Penpot behavior where theme context is
    // part of the document, not per-user UI state.
    const yActiveModes = this.ydoc.getMap<string>(ACTIVE_MODES);
    const ySetStatuses = this.ydoc.getMap<string>(SET_STATUSES);
    this.yMeta = yMeta;
    this.yPages = yPages;

    this.bindingIndex = new VariableBindingIndex();
    this.componentRegistry = new ComponentRegistry();

    this.variableStore = new VariableStore(
      this.ydoc,
      ySets,
      yModes,
      yCollections,
      yActiveModes,
      ySetStatuses,
      this,
    );

    // Bootstrap any pre-existing pages in the empty doc. For cold-start with
    // no persistence, `bootstrapIfEmpty` below will seed meta + default page;
    // the post-seed observer fires `reconcilePages` which bootstraps the new
    // page. For hot-start with persistence, the persisted pages get bootstrapped
    // by a second `bootstrapIfEmpty` call after sync (it no-ops on seeding and
    // `reconcilePages` picks up the loaded pages).
    yPages.forEach((yPage, id) => {
      this.bootstrapPage(id, yPage);
    });

    // Observe page add/remove + per-page name/index changes. `observeDeep`
    // fires once per transaction covering both the top-level key changes
    // (add/remove) and nested field writes (rename, reorder).
    this.pageObserver = () => {
      this.reconcilePages(yPages);
      this.notifyPageListListeners();
    };
    yPages.observeDeep(this.pageObserver);

    // UndoManager scope covers everything in the doc. Y.UndoManager accepts
    // heterogeneous AbstractType instances; we widen to AbstractType<unknown>
    // because the different Y.Map value types don't unify otherwise.
    const scope: Y.AbstractType<unknown>[] = [
      ...[...this.pages.values()].map((p) => p.yNodes as Y.AbstractType<unknown>),
      ySets as Y.AbstractType<unknown>,
      yModes as Y.AbstractType<unknown>,
      yCollections as Y.AbstractType<unknown>,
      yActiveModes as Y.AbstractType<unknown>,
      ySetStatuses as Y.AbstractType<unknown>,
      yMeta as Y.AbstractType<unknown>,
    ];
    this._undo = new Undo(scope, this);

    // Seed the doc (meta + default page) only if it's genuinely empty.
    // Writes use a dedicated origin so Y.UndoManager (trackedOrigin = this)
    // skips them — user's first undo won't revert seeding.
    this.bootstrapIfEmpty();
  }

  /** Bind an IndexedDB provider. Resolves when initial sync is done.
   *  Failures (private browsing, quota, unsupported) are logged and the doc
   *  continues to run without a local cache. */
  async attachPersistence(dbName: string): Promise<void> {
    if (this.destroyed) return;
    if (this.persistence) return;
    try {
      this.persistence = new Persistence(dbName, this.ydoc);
      await this.persistence.whenSynced();
      if (this.destroyed) {
        await this.persistence.destroy();
        return;
      }
      // Post-sync: if the persisted doc was empty, seed defaults. If it had
      // content, the guard skips seeding and the loaded pages are already
      // bootstrapped via the pages observer.
      this.bootstrapIfEmpty();
    } catch (err) {
      console.error('[WorkspaceDoc] Persistence failed; continuing without local cache', err);
      this.persistence = undefined;
    }
  }

  hasPersistence(): boolean {
    return !!this.persistence;
  }

  /**
   * Run a write that should appear as a single labeled entry in the undo
   * stack. Builds a transient `LocalOrigin` carrying the label, registers
   * it with the UndoManager so the transaction is tracked, runs `fn`, then
   * unregisters the origin. The stack-item-added handler reads the label
   * off the origin and stamps it onto `stackItem.meta`.
   *
   * Industry-standard pattern (CodeMirror/ProseMirror transaction meta).
   * A step boundary is forced via `stopCapturing()` so this mutation
   * doesn't coalesce with whatever was captured immediately before.
   */
  labeledTransact<T>(label: string, fn: () => T): T {
    const origin: LocalOrigin = { kind: 'local', label, host: this };
    const undo = this.undo;
    undo.stopCapturing();
    undo.addTrackedOrigin(origin);
    let out!: T;
    try {
      transact(this.ydoc, origin, () => {
        out = fn();
      });
    } finally {
      undo.removeTrackedOrigin(origin);
    }
    return out;
  }

  // --- Pages ---

  getPages(): readonly WorkspacePage[] {
    if (this.sortedPagesCache) return this.sortedPagesCache;
    const sorted = [...this.pages.values()].sort((a, b) =>
      a.index < b.index ? -1 : a.index > b.index ? 1 : 0,
    );
    this.sortedPagesCache = sorted;
    return sorted;
  }

  getPage(id: string): WorkspacePage | undefined {
    return this.pages.get(id);
  }

  addPage(name: string): string {
    const id = `page-${crypto.randomUUID()}`;
    transact(this.ydoc, this, () => {
      const yPage = new Y.Map<unknown>();
      yPage.set(SYS_ID, id);
      yPage.set(SYS_NAME, name);
      yPage.set(SYS_INDEX, indexAfter(this.lastPageIndex()));
      yPage.set(SYS_VERSION, 1);
      yPage.set(NODES, new Y.Map<Y.Map<unknown>>());
      this.ydoc.getMap<Y.Map<unknown>>(PAGES).set(id, yPage);
    });
    return id;
  }

  removePage(id: string): void {
    transact(this.ydoc, this, () => {
      this.ydoc.getMap<Y.Map<unknown>>(PAGES).delete(id);
    });
  }

  renamePage(id: string, name: string): void {
    transact(this.ydoc, this, () => {
      const yPage = this.ydoc.getMap<Y.Map<unknown>>(PAGES).get(id);
      yPage?.set(SYS_NAME, name);
    });
  }

  /**
   * Subscribe to page-list changes (add/remove/rename). Fires after the
   * internal reconcile has processed the Y.Doc event, so
   * `getPages()` already reflects the new state.
   */
  subscribePages(cb: () => void): () => void {
    this.pageListListeners.add(cb);
    return () => this.pageListListeners.delete(cb);
  }

  // --- Teardown ---

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    this.ydoc.getMap<Y.Map<unknown>>(PAGES).unobserveDeep(this.pageObserver);
    for (const page of this.pages.values()) page.destroy();
    this.pages.clear();
    this._undo?.destroy();
    this.variableStore.destroy();
    if (this.persistence) await this.persistence.destroy();
    this.ydoc.destroy();
  }

  // --- Internals ---

  /**
   * Seeds meta + a default page if (and only if) the underlying Y.Doc is
   * empty. Safe to call twice:
   *   1. at end of constructor (cold start, no persistence)
   *   2. after `attachPersistence` sync (hot start — guard skips seeding when
   *      persisted content already exists)
   *
   * Writes use a dedicated `BOOTSTRAP_ORIGIN` so `Y.UndoManager` (trackedOrigin
   * is `this`) skips them — user's first undo can't revert seeding.
   */
  private bootstrapIfEmpty(): void {
    if (this.destroyed) return;
    if (this.yMeta.size > 0 || this.yPages.size > 0) return;
    const pageId = `page-${crypto.randomUUID()}`;
    transact(this.ydoc, BOOTSTRAP_ORIGIN, () => {
      this.yMeta.set(META_WORKSPACE_ID, this.workspaceId);
      this.yMeta.set(META_WORKSPACE_NAME, this.workspaceName);
      this.yMeta.set(META_CREATED_AT, Date.now());
      this.yMeta.set(META_UPDATED_AT, Date.now());
      this.yMeta.set(META_STORE_VERSION, 1);
      this.yMeta.set(META_BASE_FONT_SIZE, 16);
      const yPage = new Y.Map<unknown>();
      yPage.set(SYS_ID, pageId);
      yPage.set(SYS_NAME, 'Page 1');
      yPage.set(SYS_INDEX, indexAfter(null));
      yPage.set(SYS_VERSION, 1);
      yPage.set(NODES, new Y.Map<Y.Map<unknown>>());
      this.yPages.set(pageId, yPage);
    });
  }

  private bootstrapPage(id: string, yPage: Y.Map<unknown>): void {
    const page = new WorkspacePage(this.ydoc, yPage, this);
    this.pages.set(id, page);
    // Register the page's yNodes as an undo scope before any hooks run. For
    // the constructor path, `this._undo` isn't assigned yet — initial pages
    // are instead scoped via the `scope` array passed to `new Undo(...)`. For
    // `reconcilePages` (runtime page add), the UndoManager exists and accepts
    // scope additions mid-transaction per Yjs docs — this ensures node adds
    // in the same transaction that created the page are tracked.
    if (this._undo) this._undo.addToScope(page.yNodes as Y.AbstractType<unknown>);
    // Merge per-page hooks from both cross-page indexes.
    const bindingHooks = this.bindingIndex.createHooksForPage(id, () => page.sceneGraph);
    const registryHooks = this.componentRegistry.createHooksForPage(id, () => page.sceneGraph);
    page.setHooks(mergeHooks(bindingHooks, registryHooks));
    // Rebuild indexes against any pre-existing content (cold-loaded pages).
    this.bindingIndex.rebuildPage(id, page.sceneGraph);
    this.componentRegistry.rebuildPage(id, page.sceneGraph);
  }

  private notifyPageListListeners(): void {
    // Invalidate sort cache — rename or reorder can change the order.
    this.sortedPagesCache = null;
    for (const cb of [...this.pageListListeners]) cb();
  }

  private reconcilePages(yPages: Y.Map<Y.Map<unknown>>): void {
    const liveIds = new Set([...yPages.keys()]);
    for (const id of this.pages.keys()) {
      if (!liveIds.has(id)) {
        this.bindingIndex.removePage(id);
        this.componentRegistry.removePage(id);
        this.pages.get(id)!.destroy();
        this.pages.delete(id);
      }
    }
    yPages.forEach((yPage, id) => {
      if (!this.pages.has(id)) {
        this.bootstrapPage(id, yPage);
      }
    });
    this.sortedPagesCache = null;
  }

  private lastPageIndex(): string | null {
    const pages = this.getPages();
    return pages.length > 0 ? pages[pages.length - 1]!.index || null : null;
  }
}

function mergeHooks(a: NodeLifecycleHooks, b: NodeLifecycleHooks): NodeLifecycleHooks {
  return {
    onNodeAdded: (node) => {
      a.onNodeAdded?.(node);
      b.onNodeAdded?.(node);
    },
    onNodeRemoved: (id, node) => {
      a.onNodeRemoved?.(id, node);
      b.onNodeRemoved?.(id, node);
    },
    onComponentChanged: (id, key) => {
      a.onComponentChanged?.(id, key);
      b.onComponentChanged?.(id, key);
    },
  };
}
