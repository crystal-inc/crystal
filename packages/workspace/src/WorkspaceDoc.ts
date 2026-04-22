/**
 * Top-level composition. Owns the Y.Doc for one workspace. Composes:
 *   - WorkspacePage per page (each wraps a SceneGraph)
 *   - VariableStore (sets/modes/collections)
 *   - BindingIndex + ComponentRegistry (cross-page via per-page hooks)
 *   - Undo (Y.UndoManager with all relevant maps in scope)
 *   - Persistence (optional y-indexeddb binding)
 *
 * The `WorkspaceDoc` instance itself is passed as the transaction origin,
 * so the UndoManager tracks all local writes (§4.6).
 */

import * as Y from 'yjs';
import type { NodeLifecycleHooks } from '@repo/engine/workspace';
import { VariableBindingIndex } from './BindingIndex';
import { ComponentRegistry } from './ComponentRegistry';
import { Persistence } from './Persistence';
import { Undo } from './Undo';
import { VariableStore } from './VariableStore';
import { WorkspacePage } from './WorkspacePage';
import type { VariableUIProvider } from './types';
import { transact } from './transact';
import { indexAfter } from './FractionalIndex';
import { NODES, SYS_ID, SYS_INDEX, SYS_NAME, SYS_VERSION } from './sceneKeys';

const META = 'meta';
const PAGES = 'pages';
const SETS = 'sets';
const MODES = 'modes';
const COLLECTIONS = 'collections';
const META_WORKSPACE_ID = 'workspaceId';
const META_WORKSPACE_NAME = 'workspaceName';
const META_UPDATED_AT = 'updatedAt';
const META_CREATED_AT = 'createdAt';
const META_STORE_VERSION = 'storeVersion';
const META_BASE_FONT_SIZE = 'baseFontSize';

export interface WorkspaceDocOptions {
  workspaceId: string;
  workspaceName?: string;
  uiProvider: VariableUIProvider;
}

export class WorkspaceDoc {
  readonly ydoc: Y.Doc;
  readonly bindingIndex: VariableBindingIndex;
  readonly componentRegistry: ComponentRegistry;
  readonly variableStore: VariableStore;
  readonly undo: Undo;

  private readonly pages = new Map<string, WorkspacePage>();
  private readonly pageObserver: () => void;
  private persistence?: Persistence;
  private destroyed = false;
  private sortedPagesCache: readonly WorkspacePage[] | null = null;

  constructor(opts: WorkspaceDocOptions) {
    this.ydoc = new Y.Doc();

    // Initialize top-level maps (cold docs).
    const yMeta = this.ydoc.getMap<unknown>(META);
    const yPages = this.ydoc.getMap<Y.Map<unknown>>(PAGES);
    const ySets = this.ydoc.getMap<Y.Map<unknown>>(SETS);
    const yModes = this.ydoc.getMap<Y.Map<unknown>>(MODES);
    const yCollections = this.ydoc.getMap<Y.Map<unknown>>(COLLECTIONS);

    // Seed meta if new.
    if (!yMeta.has(META_WORKSPACE_ID)) {
      transact(this.ydoc, this, () => {
        yMeta.set(META_WORKSPACE_ID, opts.workspaceId);
        yMeta.set(META_WORKSPACE_NAME, opts.workspaceName ?? 'Untitled');
        yMeta.set(META_CREATED_AT, Date.now());
        yMeta.set(META_UPDATED_AT, Date.now());
        yMeta.set(META_STORE_VERSION, 1);
        yMeta.set(META_BASE_FONT_SIZE, 16);
      });
    }

    this.bindingIndex = new VariableBindingIndex();
    this.componentRegistry = new ComponentRegistry();

    this.variableStore = new VariableStore(
      this.ydoc,
      ySets,
      yModes,
      yCollections,
      this,
      opts.uiProvider,
    );

    // Ensure at least one page exists for a freshly created workspace.
    if (yPages.size === 0) {
      const pageId = `page-${crypto.randomUUID()}`;
      transact(this.ydoc, this, () => {
        const yPage = new Y.Map<unknown>();
        yPage.set(SYS_ID, pageId);
        yPage.set(SYS_NAME, 'Page 1');
        yPage.set(SYS_INDEX, indexAfter(null));
        yPage.set(SYS_VERSION, 1);
        yPage.set(NODES, new Y.Map<Y.Map<unknown>>());
        yPages.set(pageId, yPage);
      });
    }

    // Bootstrap pages (including the freshly-created initial one).
    yPages.forEach((yPage, id) => {
      this.bootstrapPage(id, yPage);
    });

    // Observe page add/remove.
    this.pageObserver = () => this.reconcilePages(yPages);
    yPages.observe(this.pageObserver);

    // UndoManager scope covers everything in the doc. Y.UndoManager accepts
    // heterogeneous AbstractType instances; we widen to AbstractType<unknown>
    // because the different Y.Map value types don't unify otherwise.
    const scope: Y.AbstractType<unknown>[] = [
      ...[...this.pages.values()].map((p) => p.yNodes as Y.AbstractType<unknown>),
      ySets as Y.AbstractType<unknown>,
      yModes as Y.AbstractType<unknown>,
      yCollections as Y.AbstractType<unknown>,
      yMeta as Y.AbstractType<unknown>,
    ];
    this.undo = new Undo(scope, this);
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
      if (this.destroyed) await this.persistence.destroy();
    } catch (err) {
      console.error('[WorkspaceDoc] Persistence failed; continuing without local cache', err);
      this.persistence = undefined;
    }
  }

  hasPersistence(): boolean {
    return !!this.persistence;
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

  // --- Teardown ---

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    this.ydoc.getMap<Y.Map<unknown>>(PAGES).unobserve(this.pageObserver);
    for (const page of this.pages.values()) page.destroy();
    this.pages.clear();
    this.undo.destroy();
    this.variableStore.destroy();
    if (this.persistence) await this.persistence.destroy();
    this.ydoc.destroy();
  }

  // --- Internals ---

  private bootstrapPage(id: string, yPage: Y.Map<unknown>): void {
    const page = new WorkspacePage(this.ydoc, yPage, this);
    this.pages.set(id, page);
    // Merge per-page hooks from both cross-page indexes.
    const bindingHooks = this.bindingIndex.createHooksForPage(id, () => page.sceneGraph);
    const registryHooks = this.componentRegistry.createHooksForPage(id, () => page.sceneGraph);
    page.setHooks(mergeHooks(bindingHooks, registryHooks));
    // Rebuild indexes against any pre-existing content (cold-loaded pages).
    this.bindingIndex.rebuildPage(id, page.sceneGraph);
    this.componentRegistry.rebuildPage(id, page.sceneGraph);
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
        this.undo.addToScope(this.pages.get(id)!.yNodes as Y.AbstractType<unknown>);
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

