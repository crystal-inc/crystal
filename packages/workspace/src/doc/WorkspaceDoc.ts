/**
 * Top-level composition. Owns the Y.Doc for one workspace. Composes:
 *   - WorkspacePage per page (each wraps a SceneGraph)
 *   - VariableStore (sets/modes/collections/activeModes/setStatuses)
 *   - ValueSourceIndex + ComponentRegistry (cross-page via per-page hooks)
 *   - Undo (Y.UndoManager with all relevant maps in scope)
 *   - Persistence (optional y-indexeddb binding)
 *
 * The `WorkspaceDoc` instance itself is passed as the default transaction
 * origin, so the UndoManager tracks all local writes. Writes that should
 * appear as a single named item in the undo stack go through
 * `atomic(label, fn)` which carries a structured `LocalOrigin`.
 */

import * as Y from 'yjs';
import type { NodeLifecycleHooks } from '@repo/engine/scene';
import { ValueSourceIndex } from '../indexes/ValueSourceIndex';
import { ComponentRegistry } from '../indexes/ComponentRegistry';
import { Persistence } from '../persistence/Persistence';
import { Undo } from '../undo/Undo';
import { VariableStore, SET_VARIABLES } from '@repo/engine/variables';
import { WorkspacePage } from './WorkspacePage';
import { PluginDataStore, assertPluginDataRoot, initializeFreshPluginDataRoot } from '../plugin-data/PluginDataStore';
import { createRefCountedPool } from '@repo/shared';
import { transact, type LocalOrigin } from '@repo/engine/scene';
import { attachAtomic } from '../atomic/attachAtomic';
import { indexAfter } from '@repo/engine/scene';
import {
  assertCurrentWorkspaceSchemaVersion,
  CURRENT_WORKSPACE_SCHEMA_VERSION,
  WorkspaceSchemaVersionError,
} from './workspaceSchema';
import {
  COMPONENT_SET_DEFAULT_VARIANT_ID,
  INSTANCE_ACTIVE_VARIANT_ID,
  INSTANCE_MAIN_COMPONENT_ID,
  NODES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_PARENT_ID,
  SYS_VERSION,
} from '@repo/engine/scene';

const META = 'meta';
const PAGES = 'pages';
const SETS = 'sets';
const MODES = 'modes';
const COLLECTIONS = 'collections';
const ACTIVE_MODES = 'activeModes';
const SET_STATUSES = 'setStatuses';
const CANVAS_BACKGROUND = 'canvasBackground';
const CANVAS_BG_PATTERN = 'pattern';
const CANVAS_BG_COLOR = 'color';
const EDITING_SESSIONS = 'editingSessions';
const IMAGES = 'images';
const PLUGIN_DATA = 'pluginData';
const META_WORKSPACE_ID = 'workspaceId';
const META_WORKSPACE_NAME = 'workspaceName';
const META_UPDATED_AT = 'updatedAt';
const META_CREATED_AT = 'createdAt';
const META_STORE_VERSION = 'storeVersion';
const META_BASE_FONT_SIZE = 'baseFontSize';

const KNOWN_ROOTS = new Set([
  META,
  PAGES,
  SETS,
  MODES,
  COLLECTIONS,
  ACTIVE_MODES,
  SET_STATUSES,
  CANVAS_BACKGROUND,
  EDITING_SESSIONS,
  IMAGES,
  PLUGIN_DATA,
]);

interface WorkspaceRoots {
  readonly meta: Y.Map<unknown>;
  readonly pages: Y.Map<Y.Map<unknown>>;
  readonly sets: Y.Map<Y.Map<unknown>>;
  readonly modes: Y.Map<Y.Map<unknown>>;
  readonly collections: Y.Map<Y.Map<unknown>>;
  readonly activeModes: Y.Map<string>;
  readonly setStatuses: Y.Map<string>;
  readonly canvasBackground: Y.Map<unknown>;
  readonly editingSessions: Y.Map<string | null>;
  readonly images: Y.Map<Uint8Array>;
  readonly pluginData: Y.Map<unknown>;
}

export type CanvasBackgroundPattern = 'dots' | 'plain';

export interface CanvasBackground {
  pattern: CanvasBackgroundPattern;
  color: string;
}

const DEFAULT_CANVAS_BACKGROUND: CanvasBackground = {
  pattern: 'dots',
  color: '#f6f7f8',
};

export interface WorkspaceDocOptions {
  workspaceId: string;
  workspaceName?: string;
}

export interface WorkspacePersistenceProvider {
  whenSynced(): Promise<void>;
  destroy(): Promise<void>;
}

export type WorkspacePersistenceFactory = (
  dbName: string,
  doc: Y.Doc,
) => WorkspacePersistenceProvider;

export class WorkspacePersistenceError extends Error {
  readonly code = 'WorkspacePersistenceFailed' as const;
  readonly stage: 'construction' | 'synchronization';
  readonly cause: unknown;

  constructor(stage: 'construction' | 'synchronization', cause: unknown) {
    super(`Workspace persistence ${stage} failed`);
    this.name = 'WorkspacePersistenceError';
    this.stage = stage;
    this.cause = cause;
  }
}

/** @internal Observable only through the test-only WorkspaceTesting seam. */
export interface WorkspaceRuntimeAttachmentState {
  pageObserverAttached: boolean;
  canvasObserverAttached: boolean;
  editingObserverAttached: boolean;
  undoInitialized: boolean;
  variableStoreInitialized: boolean;
}

/**
 * Canonical IndexedDB database name for a workspace id. Centralised so web
 * consumers that need to directly drop the db (e.g. "delete workspace" UX)
 * don't duplicate the naming convention.
 */
export function workspaceDbName(workspaceId: string): string {
  return `designer-workspace-${workspaceId}`;
}

const BOOTSTRAP_ORIGIN: LocalOrigin = { kind: 'bootstrap' };
const DRAG_ORIGIN: LocalOrigin = { kind: 'drag' };

/**
 * Coalesces concurrent `WorkspaceDoc.open()` calls for the same workspace
 * id into one shared instance. React 19 StrictMode double-mounts effects
 * in dev, so `useBootstrapWorkspace` fires `open()` twice in parallel;
 * without coalescing, each call would build its own `IndexeddbPersistence`,
   * run initialization independently, and seed a duplicate page on
 * every refresh.
 *
 * The pool also defers teardown briefly so a release-then-reacquire (the
 * StrictMode unmount→remount sequence even when destroy fires before the
 * second open) reuses the same instance — preventing the worse failure
 * mode where UI hooks bind to one graph while writes land on another.
 */
const docPool = createRefCountedPool<WorkspaceDoc>();

export class WorkspaceDoc {
  readonly ydoc: Y.Doc;
  readonly valueSourceIndex: ValueSourceIndex;
  readonly componentRegistry: ComponentRegistry;
  private _variableStore: VariableStore | null = null;
  private _pluginData: PluginDataStore | null = null;
  /** Canonical runtime store is unavailable until hydration + schema gating finish. */
  get variableStore(): VariableStore {
    if (!this._variableStore) {
      throw new Error('WorkspaceDoc variableStore is unavailable before schema initialization');
    }
    return this._variableStore;
  }
  get pluginData(): PluginDataStore {
    if (!this._pluginData) throw new Error('WorkspaceDoc pluginData is unavailable before schema initialization');
    return this._pluginData;
  }

  /** Run a labeled atomic action — see `src/atomic/attachAtomic.ts`. The
   *  real implementation is installed by `attachAtomic(this)` after the
   *  schema gate succeeds. The placeholder below catches the corner case where
   *  a caller tries to call `.atomic(...)` before initialization completed —
   *  surfacing a diagnosable error instead of `this.atomic is not a function`.
   *
   *  ISOLATE by default: `AtomicContext` brackets every action with
   *  `stopCapturing()` (open + commit) → exactly one undo entry, never merged
   *  with neighbours. This is the ONLY tracked write path for user actions —
   *  discrete edits (typed field commits, menu actions) and, via the
   *  batch-on-release `LiveEditSession` primitive (`apps/web` `useLiveEditSession` +
   *  the renderer gestures), the single commit that lands a whole drag gesture
   *  as one entry.
   *
   *  COALESCE (time-adjacent tracked writes folding into one entry inside
   *  `Undo.CAPTURE_TIMEOUT`) = this MINUS the stopCapturing boundary. The only
   *  coalescing writer is per-keystroke text typing, via a tracked `ySyncPlugin`
   *  origin (`currentDoc.ts`) — NOT this method. `atomic` need not expose the
   *  choice; a first non-text coalesce caller ⇒ add an optional
   *  `{ capture?: 'isolate' | 'coalesce' }` (default `'isolate'`), non-breaking. */
  atomic: <T>(label: string, fn: () => T | Promise<T>) => Promise<T> = () => {
    throw new Error(
      'WorkspaceDoc.atomic invoked before attachAtomic — likely a constructor-ordering bug',
    );
  };

  /** Run an async write that should NOT appear in the undo stack — the async,
   *  untracked counterpart of `ephemeralLive` (which is sync-only). All
   *  Yjs writes inside `fn` (including SceneGraph mutations that would
   *  normally route through the tracked WorkspaceDoc origin) are made
   *  untracked for the duration of the call, so `Y.UndoManager` records no
   *  stack item. Installed by `attachAtomic(this)`; the placeholder surfaces
   *  a diagnosable error if invoked before installation.
   *
   *  CONSTRAINT: must NOT overlap an in-flight `atomic`. `atomic` and
   *  `ephemeral` share the document origin, so an atomic write landing during
   *  an open ephemeral window would be silently dropped from undo history.
   *  Intended for self-contained transient work (e.g. offscreen thumbnail
   *  capture) that does not run concurrently with user-driven atomics. */
  ephemeral: <T>(fn: () => T | Promise<T>) => Promise<T> = () => {
    throw new Error(
      'WorkspaceDoc.ephemeral invoked before attachAtomic — likely a constructor-ordering bug',
    );
  };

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
  private pageObserver: (() => void) | null = null;
  /**
   * Per-page shallow observers for SYS_NAME / SYS_INDEX changes. Attached in
   * `bootstrapPage`, detached in `reconcilePages` when a page is removed.
   * Must be `observe` (not `observeDeep`) on each yPage — using `observeDeep`
   * on the yPages registry poisons the SceneGraph's `yNodes.observeDeep` by
   * turning its event paths into absolute paths (Yjs quirk: when an ancestor
   * is observeDeep, inner observers receive paths relative to the ancestor
   * instead of relative to themselves).
   */
  private readonly pageMetaObservers = new Map<string, () => void>();
  private roots: WorkspaceRoots | null = null;
  private get yMeta(): Y.Map<unknown> { return this.requireRoots().meta; }
  private get yPages(): Y.Map<Y.Map<unknown>> { return this.requireRoots().pages; }
  private get ySets(): Y.Map<Y.Map<unknown>> { return this.requireRoots().sets; }
  private get yModes(): Y.Map<Y.Map<unknown>> { return this.requireRoots().modes; }
  private get yCollections(): Y.Map<Y.Map<unknown>> { return this.requireRoots().collections; }
  private get yActiveModes(): Y.Map<string> { return this.requireRoots().activeModes; }
  private get ySetStatuses(): Y.Map<string> { return this.requireRoots().setStatuses; }
  private get yCanvasBackground(): Y.Map<unknown> {
    return this.requireRoots().canvasBackground;
  }
  /**
   * Per-client text-editing sessions. Each Y.Doc client (one per user in a
   * future multiplayer world) writes its current editing target into its own
   * slot keyed by `ydoc.clientID`. Tracked by the local UndoManager so that
   * entering/exiting text editing produces a stack item — the editing-store
   * sidecar then restores the node + selection on undo.
   *
   * Storing this in the Y.Doc (rather than session-only Zustand) keeps the
   * undo entries coherent across the whole document and primes the future
   * multiplayer awareness lane: remote clients can read this map to render
   * "user X is editing node N" indicators without a separate channel.
   *
   * `trackedOrigins` keeps cross-client undo isolated: only writes from this
   * `WorkspaceDoc` instance go on our local undo stack.
   */
  private get yEditingSessions(): Y.Map<string | null> {
    return this.requireRoots().editingSessions;
  }
  private editingSessionsObserver: (() => void) | null = null;
  private readonly editingSessionsListeners = new Set<() => void>();
  /**
   * Document image registry: content-hash → raw image bytes. Populated by the
   * facade's `createImage` (render-agent `set_image_fill` flow) and read by the
   * renderer to resolve an `ImagePaint`'s `imageHash` to a texture. Bytes are
   * stored as a plain `Uint8Array`, which Yjs persists/syncs natively. Minimal
   * by design — no eviction / GC; the hash is computed by the caller.
   */
  private get yImages(): Y.Map<Uint8Array> { return this.requireRoots().images; }
  private get yPluginData(): Y.Map<unknown> { return this.requireRoots().pluginData; }
  private readonly canvasBackgroundListeners = new Set<() => void>();
  private canvasBackgroundObserver: (() => void) | null = null;
  /** Reference-stable snapshot of the canvas background; invalidated by the
   *  Y observer so `useSyncExternalStore` consumers don't loop. */
  private canvasBackgroundCache: CanvasBackground | null = null;
  private readonly workspaceId: string;
  private readonly workspaceName: string;
  private persistence?: WorkspacePersistenceProvider;
  private destroyed = false;
  private runtimeInitialized = false;
  private sortedPagesCache: readonly WorkspacePage[] | null = null;
  private readonly pageListListeners = new Set<() => void>();

  /**
   * Open a `WorkspaceDoc` backed by y-indexeddb. This is the canonical entry
   * point for production — persistence is always attached, the initial sync
   * is awaited, and the doc is seeded with a default page ONLY when the
   * underlying IDB is empty.
   *
   * Sequencing guarantee: construct → attach → wait for sync → seed-if-empty.
   * This prevents the duplicate-page bug where a constructor-time seed would
   * collide with persisted state on subsequent visits (amplified 2× under
   * React StrictMode effects).
   *
   * Tests that want an isolated, in-memory doc should use
   * `WorkspaceTesting.open(...)` from `@repo/workspace/testing`.
   */
  static open(opts: WorkspaceDocOptions): Promise<WorkspaceDoc> {
    return docPool.acquire(opts.workspaceId, async () => {
      const doc = new WorkspaceDoc(opts);
      try {
        await doc.attachPersistence(workspaceDbName(opts.workspaceId));
        await doc.initializeAfterHydration();
        return doc;
      } catch (error) {
        await doc.teardown(error);
        throw error;
      }
    });
  }

  /**
   * @internal
   *
   * Test-only factory. Attaches NO persistence — state lives in memory for
   * the instance's lifetime. Exposed publicly on the class solely because
   * it needs access to the private constructor; production code must NEVER
   * call this (it silently drops all user data on refresh).
   *
   * Import `WorkspaceTesting` from `@repo/workspace/testing` and call its
   * `.open(...)` — the subpath export keeps test-only usage visible in
   * imports and lintable.
   */
  static async __openInMemoryForTesting(opts: WorkspaceDocOptions): Promise<WorkspaceDoc> {
    const doc = new WorkspaceDoc(opts);
    try {
      await doc.initializeAfterHydration();
      return doc;
    } catch (error) {
      await doc.teardown(error);
      throw error;
    }
  }

  /** @internal Test seam that mirrors a persistence update arriving after construction. */
  static async __openFromUpdateForTesting(
    opts: WorkspaceDocOptions,
    update: Uint8Array,
  ): Promise<WorkspaceDoc> {
    const doc = new WorkspaceDoc(opts);
    try {
      await Promise.resolve();
      Y.applyUpdate(doc.ydoc, update);
      await doc.initializeAfterHydration();
      return doc;
    } catch (error) {
      await doc.teardown(error);
      throw error;
    }
  }

  /** @internal Diagnostic seam for fail-closed persistence lifecycle tests. */
  static async __inspectPersistentOpenFailureForTesting(
    opts: WorkspaceDocOptions,
    factory: WorkspacePersistenceFactory,
  ): Promise<{
    error: unknown;
    attachments: WorkspaceRuntimeAttachmentState;
    hasPersistence: boolean;
    update: Uint8Array;
    stateVector: Uint8Array;
    ydocDestroyed: boolean;
  }> {
    const doc = new WorkspaceDoc(opts);
    let ydocDestroyed = false;
    doc.ydoc.on('destroy', () => { ydocDestroyed = true; });
    let error: unknown;
    try {
      await doc.attachPersistence(workspaceDbName(opts.workspaceId), factory);
      await doc.initializeAfterHydration();
    } catch (caught) {
      error = caught;
      await doc.teardown(caught);
    }
    const diagnostic = {
      error,
      attachments: doc.runtimeAttachmentState(),
      hasPersistence: doc.hasPersistence(),
      update: Y.encodeStateAsUpdate(doc.ydoc),
      stateVector: Y.encodeStateVector(doc.ydoc),
      ydocDestroyed,
    };
    if (!error) await doc.teardown();
    return diagnostic;
  }

  /** @internal Diagnostic seam proving the schema gate precedes runtime attachment. */
  static async __inspectUpdateGateForTesting(
    opts: WorkspaceDocOptions,
    update: Uint8Array,
  ): Promise<{
    error: unknown;
    beforeGate: WorkspaceRuntimeAttachmentState;
    afterFailure: WorkspaceRuntimeAttachmentState;
    stateChanged: boolean;
    stateVectorChanged: boolean;
  }> {
    const doc = new WorkspaceDoc(opts);
    Y.applyUpdate(doc.ydoc, update);
    const beforeState = Y.encodeStateAsUpdate(doc.ydoc);
    const beforeStateVector = Y.encodeStateVector(doc.ydoc);
    const beforeGate = doc.runtimeAttachmentState();
    let error: unknown;
    try {
      await doc.initializeAfterHydration();
    } catch (caught) {
      error = caught;
    }
    const afterState = Y.encodeStateAsUpdate(doc.ydoc);
    const afterStateVector = Y.encodeStateVector(doc.ydoc);
    const afterFailure = doc.runtimeAttachmentState();
    await doc.teardown();
    return {
      error,
      beforeGate,
      afterFailure,
      stateChanged: !uint8ArraysEqual(beforeState, afterState),
      stateVectorChanged: !uint8ArraysEqual(beforeStateVector, afterStateVector),
    };
  }

  /**
   * Low-level constructor. Prefer `WorkspaceDoc.open(...)` — it handles
   * seeding and persistence lifecycle correctly.
   *
   * Direct construction yields an unseeded, schema-ungated doc. Async factory
   * initialization must complete before the instance can escape.
   */
  private constructor(opts: WorkspaceDocOptions) {
    this.ydoc = new Y.Doc();
    this.workspaceId = opts.workspaceId;
    this.workspaceName = opts.workspaceName ?? 'Untitled';

    this.valueSourceIndex = new ValueSourceIndex();
    this.componentRegistry = new ComponentRegistry();

    // IMPORTANT: we do NOT seed the doc in the constructor. Seeding must
    // happen AFTER `attachPersistence` has synced the IndexedDB state, so
    // that constructor-time seeding doesn't collide with persisted pages
    // and produce duplicates on subsequent visits (each visit would add a
    // fresh seed page UUID on top of the persisted ones, then Yjs merges
    // both, leading to N+1 pages per visit — plus 2× under React StrictMode).
    //
    // Cold-start callers without persistence still enter through the async
    // factory so the schema gate completes before the instance escapes.
  }

  /**
   * Bind an IndexedDB provider. Resolves when initial sync is done.
   * Construction and synchronization failures reject the open operation so
   * callers never receive a document that silently fell back to memory only.
   *
   * Private — call `WorkspaceDoc.open({ ..., persistence: { dbName } })`
   * instead. The open-time factory guarantees correct sequencing of
   * construct → attach → sync → seed.
   */
  private async attachPersistence(
    dbName: string,
    factory: WorkspacePersistenceFactory = (name, doc) => new Persistence(name, doc),
  ): Promise<void> {
    if (this.destroyed) return;
    if (this.persistence) return;
    let provider: WorkspacePersistenceProvider;
    try {
      provider = factory(dbName, this.ydoc);
    } catch (cause) {
      throw new WorkspacePersistenceError('construction', cause);
    }
    try {
      await provider.whenSynced();
      if (this.destroyed) {
        await provider.destroy();
        return;
      }
    } catch (cause) {
      await provider.destroy().catch(() => undefined);
      throw new WorkspacePersistenceError('synchronization', cause);
    }
    this.persistence = provider;
  }

  hasPersistence(): boolean {
    return !!this.persistence;
  }

  /**
   * Run a write that should NOT appear in the undo stack. Used by live-preview
   * gesture ticks (drag/resize) to mutate the scene graph every frame without
   * polluting history — the `drag` origin is never added to UndoManager's
   * tracked set, so the manager skips these transactions.
   *
   * On `pointerup`, the gesture pairs one `ephemeralLive(revert)` with
   * one `doc.atomic('Move', reapply)` to land the whole gesture as a
   * single A→B stack item.
   *
   * Yjs flattens nested transactions — inner `SceneGraph` mutations (which
   * themselves call `transact(ydoc, workspaceDoc, …)`) inherit the outermost
   * origin, so the `drag` tag propagates without the engine needing to know.
   */
  ephemeralLive(fn: () => void): void {
    transact(this.ydoc, DRAG_ORIGIN, fn);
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
      this.yPages.set(id, yPage);
    });
    return id;
  }

  removePage(id: string): void {
    transact(this.ydoc, this, () => {
      this.yPages.delete(id);
    });
  }

  renamePage(id: string, name: string): void {
    transact(this.ydoc, this, () => {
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
    transact(this.ydoc, this, () => {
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
   * `instance.mainComponentId` / `activeVariantId`) are remapped through the
   * `oldId → newId` map so the new page's hierarchy is self-contained.
   *
   * Returns the new page id.
   */
  duplicatePage(id: string, newName?: string): string {
    const newPageId = `page-${crypto.randomUUID()}`;
    transact(this.ydoc, this, () => {
      const yPages = this.yPages;
      const source = yPages.get(id);
      if (!source) return;

      const sourceNodes = source.get(NODES) as Y.Map<Y.Map<unknown>> | undefined;
      const sourceName = (source.get(SYS_NAME) as string | undefined) ?? 'Untitled';

      // Pre-compute id remap so parent/ref rewrites can be done in a single pass.
      const idMap = new Map<string, string>();
      if (sourceNodes) {
        for (const oldId of sourceNodes.keys()) {
          idMap.set(oldId, crypto.randomUUID());
        }
      }

      const newYNodes = new Y.Map<Y.Map<unknown>>();
      const yPage = new Y.Map<unknown>();
      yPage.set(SYS_ID, newPageId);
      yPage.set(SYS_NAME, newName ?? `${sourceName} copy`);
      yPage.set(SYS_INDEX, indexAfter(this.lastPageIndex()));
      yPage.set(SYS_VERSION, 1);
      yPage.set(NODES, newYNodes);
      // Attach to the doc first so subsequent nested sets have a live parent.
      yPages.set(newPageId, yPage);

      if (sourceNodes) {
        sourceNodes.forEach((yNode, oldId) => {
          const newId = idMap.get(oldId)!;
          // Read remap-relevant fields from the SOURCE before cloning — the
          // cloned Y.Map must be attached to its parent before any reads/writes
          // on it, so we gather the remap inputs from the source first.
          const oldParent = yNode.get(SYS_PARENT_ID) as string | null | undefined;
          const oldDefaultVariant = yNode.get(COMPONENT_SET_DEFAULT_VARIANT_ID) as string | undefined;
          const oldMainComponent = yNode.get(INSTANCE_MAIN_COMPONENT_ID) as string | undefined;
          const oldActiveVariant = yNode.get(INSTANCE_ACTIVE_VARIANT_ID) as string | undefined;

          const cloned = deepCloneYMap(yNode);
          // Attach before mutating to ensure Y-internal state is valid.
          newYNodes.set(newId, cloned);

          cloned.set(SYS_ID, newId);
          cloned.set(SYS_PARENT_ID, oldParent ? idMap.get(oldParent) ?? oldParent : null);
          if (oldDefaultVariant !== undefined) {
            cloned.set(COMPONENT_SET_DEFAULT_VARIANT_ID, idMap.get(oldDefaultVariant) ?? oldDefaultVariant);
          }
          if (oldMainComponent !== undefined) {
            // Instances may point at a component in another page — only remap
            // when the target was inside the duplicated page.
            cloned.set(INSTANCE_MAIN_COMPONENT_ID, idMap.get(oldMainComponent) ?? oldMainComponent);
          }
          if (oldActiveVariant !== undefined) {
            cloned.set(INSTANCE_ACTIVE_VARIANT_ID, idMap.get(oldActiveVariant) ?? oldActiveVariant);
          }
        });
      }
    });
    return newPageId;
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

  // --- Canvas background (shared doc state) ---
  //
  // TODO(per-user-canvas): canvas VIEWING settings should be PER-USER, not shared
  // doc state. Today `canvasBackground` lives in the shared `ydoc` (synced to
  // every collaborator + on the undo stack), so a team working on ONE design all
  // see the same background. That is wrong for a viewing preference: each person
  // should pick their own — background colour/pattern AND the rest of the canvas
  // config (e.g. whether the pixel/dot grid shows when zoomed in, etc.), like an
  // app theme, NOT a design element.
  //
  // The planned move: relocate the whole canvas configuration out of `ydoc` into
  // a per-user store (localStorage / a per-user awareness slot) — NOT synced, NOT
  // a document-undo action. The batch-on-release gesture then commits to that
  // per-user store instead of `setCanvasBackground` here, and the renderer reads
  // the per-user config. The live-preview overlay (the `gesture/canvasBackground`
  // keyed slot, already local-only) stays; only the COMMIT target changes from
  // the shared doc to the per-user store.

  getCanvasBackground(): CanvasBackground {
    if (this.canvasBackgroundCache) return this.canvasBackgroundCache;
    const pattern = this.yCanvasBackground.get(CANVAS_BG_PATTERN) as CanvasBackgroundPattern | undefined;
    const color = this.yCanvasBackground.get(CANVAS_BG_COLOR) as string | undefined;
    this.canvasBackgroundCache = {
      pattern: pattern ?? DEFAULT_CANVAS_BACKGROUND.pattern,
      color: color ?? DEFAULT_CANVAS_BACKGROUND.color,
    };
    return this.canvasBackgroundCache;
  }

  setCanvasBackground(partial: Partial<CanvasBackground>): void {
    transact(this.ydoc, this, () => {
      if (partial.pattern !== undefined) {
        this.yCanvasBackground.set(CANVAS_BG_PATTERN, partial.pattern);
      }
      if (partial.color !== undefined) {
        this.yCanvasBackground.set(CANVAS_BG_COLOR, partial.color);
      }
    });
  }

  subscribeCanvasBackground(cb: () => void): () => void {
    this.canvasBackgroundListeners.add(cb);
    return () => this.canvasBackgroundListeners.delete(cb);
  }

  // --- Editing sessions (per-client text-editing marker) ---

  /**
   * Write the local client's editing-session target. Must be called inside
   * `doc.atomic(label, fn)` — the atomic's stack item is what carries the
   * undoable "enter editing" / "exit editing" semantics. The Y.Map slot is
   * keyed by the local `ydoc.clientID` so concurrent clients don't clobber
   * each other.
   *
   * Wraps the Y.Map write in `transact(..., this, ...)` so the WorkspaceDoc
   * instance is the Yjs transaction origin — that's what makes the write
   * appear on the UndoManager's tracked origin set (matching how the
   * SceneGraph routes all of its mutations).
   *
   * Passing `null` clears the slot rather than deleting the key; this keeps
   * the undo inverse symmetric (a future write can replace it cleanly).
   */
  setLocalEditingNodeId(nodeId: string | null): void {
    transact(this.ydoc, this, () => {
      this.yEditingSessions.set(String(this.ydoc.clientID), nodeId);
    });
  }

  /**
   * Untracked variant of `setLocalEditingNodeId`. Writes through the same
   * ephemeral origin as drag-tick presence — Yjs `UndoManager` skips it, so
   * no stack item is produced. Use for system-driven exits where the source
   * action already has its own undo entry (the selection-pruning path on
   * node removal) or where undoing wouldn't make sense (page switch).
   */
  setLocalEditingNodeIdSilently(nodeId: string | null): void {
    this.ephemeralLive(() => {
      this.yEditingSessions.set(String(this.ydoc.clientID), nodeId);
    });
  }

  /** Read the local client's current editing-session target. */
  getLocalEditingNodeId(): string | null {
    return this.yEditingSessions.get(String(this.ydoc.clientID)) ?? null;
  }

  /**
   * Subscribe to any change in the editing-sessions map. Used by the
   * apps/web editing store to bridge Y.Doc state into Zustand on undo/redo,
   * and (future) by multiplayer awareness UI to render remote-user editing
   * indicators.
   */
  subscribeEditingSessions(cb: () => void): () => void {
    this.editingSessionsListeners.add(cb);
    return () => this.editingSessionsListeners.delete(cb);
  }

  // --- Image registry (content-hash → bytes) ---

  /**
   * Register image bytes under their content hash. The caller computes `hash`
   * (the render-agent facade uses the reference's deterministic hash so the
   * same bytes always map to the same key). Idempotent: re-adding the same
   * hash overwrites with identical bytes. Written under the WorkspaceDoc
   * tracked origin so the registry entry rides on the same undo step as the
   * fill that references it.
   */
  addImage(hash: string, bytes: Uint8Array): void {
    transact(this.ydoc, this, () => {
      this.yImages.set(hash, bytes);
    });
  }

  /** Read image bytes by content hash, or `null` if unregistered. */
  getImage(hash: string): Uint8Array | null {
    return this.yImages.get(hash) ?? null;
  }

  // --- Teardown ---

  destroy(): Promise<void> {
    if (this.destroyed) return Promise.resolve();
    return docPool.release(this.workspaceId, () => this.teardown());
  }

  private async teardown(primaryError?: unknown): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    const cleanupErrors: unknown[] = [];
    const attempt = async (cleanup: () => void | Promise<void>): Promise<void> => {
      try {
        await cleanup();
      } catch (error) {
        cleanupErrors.push(error);
      }
    };
    // Best-effort: clear our local editing-session slot before tearing down
    // so the persisted Y.Doc doesn't accumulate one stale `clientID → null`
    // key per browser session over the workspace's lifetime. Untracked
    // origin — this is house-keeping, not user-undoable. Crashes / kill -9
    // will still leak a slot; that's the residual case for a
    // backend-side cleanup pass (sweep keys whose clientID isn't in the
    // current awareness presence set).
    //
    // TODO(backend-presence-sweep): once the multiplayer backend lands,
    // run a periodic / on-connect sweep here that deletes slots from
    // clients not in `awareness.getStates()`. That covers crash-leaks
    // and stale entries from peers who dropped without clean disconnect.
    await attempt(() => {
      if (this.runtimeInitialized) {
        this.ephemeralLive(() => {
          this.yEditingSessions.delete(String(this.ydoc.clientID));
        });
      }
    });
    await attempt(() => { if (this.pageObserver) this.yPages.unobserve(this.pageObserver); });
    this.pageObserver = null;
    if (this.canvasBackgroundObserver) {
      await attempt(() => this.yCanvasBackground.unobserve(this.canvasBackgroundObserver!));
    }
    this.canvasBackgroundObserver = null;
    if (this.editingSessionsObserver) {
      await attempt(() => this.yEditingSessions.unobserve(this.editingSessionsObserver!));
    }
    this.editingSessionsObserver = null;
    for (const [id, observer] of this.pageMetaObservers) {
      await attempt(() => this.yPages.get(id)?.unobserve(observer));
    }
    this.pageMetaObservers.clear();
    for (const page of this.pages.values()) await attempt(() => page.destroy());
    this.pages.clear();
    await attempt(() => this._undo?.destroy());
    this._undo = null;
    await attempt(() => this._variableStore?.destroy());
    this._variableStore = null;
    this._pluginData = null;
    await attempt(() => this.persistence?.destroy());
    this.persistence = undefined;
    await attempt(() => this.ydoc.destroy());
    if (cleanupErrors.length === 0) return;
    if (primaryError !== undefined) {
      if (typeof primaryError === 'object' || typeof primaryError === 'function') {
        try {
          Object.defineProperty(primaryError, 'cleanupErrors', {
            configurable: true,
            value: cleanupErrors,
          });
        } catch {
          // A frozen/non-extensible primary error still remains the public error.
        }
      }
      return;
    }
    throw new AggregateError(cleanupErrors, 'Workspace teardown failed');
  }

  // --- Internals ---

  /**
   * Seeds meta + a default page + a default `global` variable set if (and
   * only if) the underlying Y.Doc is empty. Idempotent — no-op when pages
   * or meta already exist.
   *
   * Private — triggered from `open()` (cold start) or `attachPersistence()`
   * (hot start). External callers should use `WorkspaceDoc.open(...)`.
   *
   * Writes use a dedicated `BOOTSTRAP_ORIGIN` so `Y.UndoManager` (trackedOrigin
   * is `this`) skips them — user's first undo can't revert seeding.
   */
  private bootstrapFreshWorkspace(): void {
    if (this.destroyed) return;
    if (this.yMeta.size > 0 || this.yPages.size > 0) return;
    const pageId = `page-${crypto.randomUUID()}`;
    const setId = `set-${crypto.randomUUID()}`;
    const ySets = this.ySets;
    transact(this.ydoc, BOOTSTRAP_ORIGIN, () => {
      this.yMeta.set(META_WORKSPACE_ID, this.workspaceId);
      this.yMeta.set(META_WORKSPACE_NAME, this.workspaceName);
      this.yMeta.set(META_CREATED_AT, Date.now());
      this.yMeta.set(META_UPDATED_AT, Date.now());
      this.yMeta.set(META_STORE_VERSION, CURRENT_WORKSPACE_SCHEMA_VERSION);
      this.yMeta.set(META_BASE_FONT_SIZE, 16);
      initializeFreshPluginDataRoot(this.yPluginData);
      const yPage = new Y.Map<unknown>();
      yPage.set(SYS_ID, pageId);
      yPage.set(SYS_NAME, 'Page 1');
      yPage.set(SYS_INDEX, indexAfter(null));
      yPage.set(SYS_VERSION, 1);
      yPage.set(NODES, new Y.Map<Y.Map<unknown>>());
      this.yPages.set(pageId, yPage);
      if (this.yCanvasBackground.size === 0) {
        this.yCanvasBackground.set(CANVAS_BG_PATTERN, DEFAULT_CANVAS_BACKGROUND.pattern);
        this.yCanvasBackground.set(CANVAS_BG_COLOR, DEFAULT_CANVAS_BACKGROUND.color);
      }
      // Default `global` variable set — gives the variable manager a target
      // to add tokens to without forcing the user to create a set first.
      // Guarded so that hot-start (which goes through the same bootstrap
      // path post-sync) doesn't double-seed when sets already exist.
      if (ySets.size === 0) {
        const yGlobalSet = new Y.Map<unknown>();
        yGlobalSet.set(SYS_ID, setId);
        yGlobalSet.set(SYS_NAME, 'global');
        yGlobalSet.set(SYS_VERSION, 1);
        yGlobalSet.set(SYS_INDEX, indexAfter(null));
        yGlobalSet.set(SET_VARIABLES, new Y.Map<Y.Map<unknown>>());
        ySets.set(setId, yGlobalSet);
      }
    });
  }

  /**
   * Runs exactly once after persistence has synchronized, or immediately for
   * documents opened without persistence.
   * A truly empty root is bootstrapped directly in the current schema; any
   * persisted root requires the exact current version.
   */
  private async initializeAfterHydration(): Promise<void> {
    if (this.destroyed) return;
    const hydrationKind = this.inspectHydratedRootTypes();
    if (hydrationKind === 'persisted') {
      const rawMeta = this.ydoc.share.get(META);
      if (!rawMeta) throw new WorkspaceSchemaVersionError(`missing root ${META}`);
      if (!isMapCompatibleHydratedRoot(rawMeta)) throw new WorkspaceSchemaVersionError(`invalid root type ${META}`);
      const hydratedMeta = rawMeta instanceof Y.Map ? rawMeta : this.ydoc.getMap<unknown>(META);
      assertCurrentWorkspaceSchemaVersion(hydratedMeta.get(META_STORE_VERSION));
      const rawPluginData = this.ydoc.share.get(PLUGIN_DATA);
      if (!rawPluginData) throw new WorkspaceSchemaVersionError(`missing root ${PLUGIN_DATA}`);
      if (!isMapCompatibleHydratedRoot(rawPluginData))
        throw new WorkspaceSchemaVersionError(`invalid root type ${PLUGIN_DATA}`);
      const hydratedPluginData =
        rawPluginData instanceof Y.Map ? rawPluginData : this.ydoc.getMap<unknown>(PLUGIN_DATA);
      assertPluginDataRoot(hydratedPluginData);
    }
    this.bindCanonicalRoots();
    if (hydrationKind === 'fresh') this.bootstrapFreshWorkspace();
    assertCurrentWorkspaceSchemaVersion(this.yMeta.get(META_STORE_VERSION));
    assertPluginDataRoot(this.yPluginData);
    if (this.destroyed) return;
    this.initializeRuntime();
  }

  private initializeRuntime(): void {
    if (this.runtimeInitialized || this.destroyed) return;

    this._pluginData = new PluginDataStore(this.yPluginData, this.ydoc, this);

    this.yPages.forEach((yPage, id) => {
      this.bootstrapPage(id, yPage);
    });

    // Observe page add/remove at the registry level ONLY. Per-page name/index
    // changes are observed via shallow `observe` on each individual yPage.
    this.pageObserver = () => {
      this.reconcilePages(this.yPages);
      this.notifyPageListListeners();
    };
    this.yPages.observe(this.pageObserver);

    this.canvasBackgroundObserver = () => this.notifyCanvasBackgroundListeners();
    this.yCanvasBackground.observe(this.canvasBackgroundObserver);

    this.editingSessionsObserver = () => this.notifyEditingSessionsListeners();
    this.yEditingSessions.observe(this.editingSessionsObserver);

    const scope: Y.AbstractType<any>[] = [
      ...[...this.pages.values()].map((page) => page.yNodes),
      this.ySets,
      this.yModes,
      this.yCollections,
      this.yActiveModes,
      this.ySetStatuses,
      this.yMeta,
      this.yCanvasBackground,
      this.yEditingSessions,
      this.yPluginData,
    ];
    this._undo = new Undo(scope, this);

    attachAtomic(this);
    this._variableStore = new VariableStore(
      this.ydoc,
      this.ySets,
      this.yModes,
      this.yCollections,
      this.yActiveModes,
      this.ySetStatuses,
      this,
    );
    this.runtimeInitialized = true;
  }

  private inspectHydratedRootTypes(): 'fresh' | 'persisted' {
    if (this.ydoc.share.size === 0) return 'fresh';
    for (const [name, root] of this.ydoc.share) {
      if (!KNOWN_ROOTS.has(name)) {
        throw new WorkspaceSchemaVersionError(`unknown root ${name}`);
      }
      if (!isMapCompatibleHydratedRoot(root)) {
        throw new WorkspaceSchemaVersionError(`invalid root type ${name}`);
      }
    }
    return 'persisted';
  }

  private bindCanonicalRoots(): void {
    if (this.roots) return;
    this.roots = {
      meta: bindRootMap<unknown>(this.ydoc, META),
      pages: bindRootMap<Y.Map<unknown>>(this.ydoc, PAGES),
      sets: bindRootMap<Y.Map<unknown>>(this.ydoc, SETS),
      modes: bindRootMap<Y.Map<unknown>>(this.ydoc, MODES),
      collections: bindRootMap<Y.Map<unknown>>(this.ydoc, COLLECTIONS),
      activeModes: bindRootMap<string>(this.ydoc, ACTIVE_MODES),
      setStatuses: bindRootMap<string>(this.ydoc, SET_STATUSES),
      canvasBackground: bindRootMap<unknown>(this.ydoc, CANVAS_BACKGROUND),
      editingSessions: bindRootMap<string | null>(this.ydoc, EDITING_SESSIONS),
      images: bindRootMap<Uint8Array>(this.ydoc, IMAGES),
      pluginData: bindRootMap<unknown>(this.ydoc, PLUGIN_DATA),
    };
  }

  private requireRoots(): WorkspaceRoots {
    if (!this.roots) {
      throw new Error('WorkspaceDoc roots are unavailable before schema initialization');
    }
    return this.roots;
  }

  private runtimeAttachmentState(): WorkspaceRuntimeAttachmentState {
    return {
      pageObserverAttached: this.pageObserver !== null,
      canvasObserverAttached: this.canvasBackgroundObserver !== null,
      editingObserverAttached: this.editingSessionsObserver !== null,
      undoInitialized: this._undo !== null,
      variableStoreInitialized: this._variableStore !== null,
    };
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
    if (this._undo) this._undo.addToScope(page.yNodes);
    // Shallow observer: sys:name / sys:index changes on this yPage trigger a
    // page-list re-sort and listener fan-out. Must be `observe` (not
    // `observeDeep`) to avoid polluting SceneGraph's nested path semantics.
    const metaObserver = () => this.notifyPageListListeners();
    yPage.observe(metaObserver);
    this.pageMetaObservers.set(id, metaObserver);
    // Merge per-page hooks from both cross-page indexes.
    const valueSourceHooks = this.valueSourceIndex.createHooksForPage(id, () => page.sceneGraph);
    const registryHooks = this.componentRegistry.createHooksForPage(id, () => page.sceneGraph);
    const pluginDataHooks: NodeLifecycleHooks = {
      onNodeRemoved: (nodeId) => this.pluginData.removeTarget(nodeId),
    };
    page.setHooks(mergeHooks(mergeHooks(valueSourceHooks, registryHooks), pluginDataHooks));
    // Rebuild indexes against any pre-existing content (cold-loaded pages).
    this.valueSourceIndex.rebuildPage(id, page.sceneGraph);
    this.componentRegistry.rebuildPage(id, page.sceneGraph);
  }

  private notifyPageListListeners(): void {
    // Invalidate sort cache — rename or reorder can change the order.
    this.sortedPagesCache = null;
    for (const cb of [...this.pageListListeners]) cb();
  }

  private notifyCanvasBackgroundListeners(): void {
    this.canvasBackgroundCache = null;
    for (const cb of [...this.canvasBackgroundListeners]) cb();
  }

  private notifyEditingSessionsListeners(): void {
    for (const cb of [...this.editingSessionsListeners]) cb();
  }

  private reconcilePages(yPages: Y.Map<Y.Map<unknown>>): void {
    const liveIds = new Set([...yPages.keys()]);
    for (const id of this.pages.keys()) {
      if (!liveIds.has(id)) {
        this.valueSourceIndex.removePage(id);
        this.componentRegistry.removePage(id);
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
    this.sortedPagesCache = null;
  }

  private lastPageIndex(): string | null {
    const pages = this.getPages();
    return pages.length > 0 ? pages[pages.length - 1]!.index || null : null;
  }
}

function bindRootMap<T>(doc: Y.Doc, name: string): Y.Map<T> {
  const existing = doc.share.get(name);
  if (existing === undefined) return doc.getMap<T>(name);
  if (!isMapCompatibleHydratedRoot(existing)) {
    throw new WorkspaceSchemaVersionError(`invalid root type ${name}`);
  }
  return existing instanceof Y.Map ? existing : doc.getMap<T>(name);
}

/**
 * Roots decoded from an update initially use Yjs's bare AbstractType. Map
 * operations populate its keyed store while sequence types populate `_start`.
 * Inspect that evidence before asking Yjs for a typed getter, since the getter
 * itself would otherwise mask an incompatible persisted root type.
 */
function isMapCompatibleHydratedRoot(root: Y.AbstractType<any>): boolean {
  if (root instanceof Y.Map) return true;
  return Object.getPrototypeOf(root) === Y.AbstractType.prototype && root._start === null;
}

/**
 * Deep-clone a Y.Map, recreating any nested Y.Map / Y.Array / Y.Text values.
 * Plain JSON values are copied via structured-clone (JSON round-trip is used
 * as a safe universal fallback since Y stored values are always JSON-shaped).
 *
 * A Y-type cannot be attached to two parents, so we cannot just re-set the
 * original child on a new map — we have to reconstruct each nested type.
 */
function deepCloneYMap(src: Y.Map<unknown>): Y.Map<unknown> {
  const dst = new Y.Map<unknown>();
  src.forEach((value, key) => {
    dst.set(key, cloneYValue(value));
  });
  return dst;
}

function cloneYValue(value: unknown): unknown {
  if (value instanceof Y.Map) {
    return deepCloneYMap(value as Y.Map<unknown>);
  }
  if (value instanceof Y.Array) {
    const out = new Y.Array<unknown>();
    const items: unknown[] = [];
    for (const item of value as Y.Array<unknown>) items.push(cloneYValue(item));
    if (items.length) out.push(items);
    return out;
  }
  if (value instanceof Y.Text) {
    return new Y.Text(value.toString());
  }
  if (value === null || typeof value !== 'object') return value;
  // Plain JSON-shaped value (array of primitives, object, etc.).
  return JSON.parse(JSON.stringify(value));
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

function uint8ArraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}
