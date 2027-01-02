/**
 * Top-level composition. Owns the Y.Doc for one workspace. Composes:
 *   - WorkspacePage per page (each wraps a SceneGraph)
 *   - TokenStore (sets/modes/collections/activeModes/setStatuses)
 *   - ValueSourceIndex + ComponentRegistry (cross-page via per-page hooks)
 *   - Undo (the HistoryManager over every document root)
 *   - Persistence (optional y-indexeddb binding)
 *
 * The `WorkspaceDoc` instance itself is passed as the default transaction
 * origin, so history tracks all local writes. Writes that should
 * appear as a single named item in the undo stack go through
 * `atomic(label, fn)` which carries a structured `LocalOrigin`.
 */

import type { ImageBodyUse } from '@repo/engine/nodes';
import type { PageCanvasBackground } from './pageCanvasBackground';
import * as Y from 'yjs';
import { workspaceImageReferences } from '../resources/imageReferences';
import { verifiedSourceFontBody } from '../resources/prepareSourceFonts';
import { ySyncPluginKey } from 'y-prosemirror';
import { ValueSourceIndex } from '../indexes/ValueSourceIndex';
import { PropertySourceDiagnostics } from '../indexes/PropertySourceDiagnostics';
import { ComponentRegistry } from '../indexes/ComponentRegistry';
import { createCompactNodePageLookup } from '../indexes/workspaceNodePageLookup';
import { NodePageIndex } from '../indexes/NodePageIndex';
import { Persistence } from '../persistence/Persistence';
import { prepareYjsWorkspaceUpgrade } from '../migrations/prepareYjsWorkspaceUpgrade';
import { WORKSPACE_SCHEMA_UPGRADE_ORIGIN } from '../migrations/schemaUpgradeOrigin';
import {
  prepareCompactWorkspaceUpgrade,
  type PreparedCompactWorkspaceUpgrade,
} from '../migrations/prepareCompactWorkspaceUpgrade';
import {
  workspaceDbName,
  WorkspacePersistenceError,
  type WorkspacePersistenceFactory,
  type WorkspacePersistenceProvider,
  type WorkspaceStorageBinding,
  type WorkspaceWriteReceipt,
  type WorkspaceWriteStatus,
  type WorkspaceCommitPreparation,
} from '../persistence/types';
import {
  Undo,
  type AtomicHistoryScope,
  type HistoryReceipt,
  type HistoryTransactionKind,
  type UndoHistoryBinding,
} from '../undo/Undo';
import { HistoryManager } from '../history/HistoryManager';
import { RoutedHistoryTarget } from '../history/RoutedHistoryTarget';
import {
  CompactDocumentState,
  decodeSnapshot,
  encodeSnapshot,
  replayBatch,
  type ClientBatch,
  type JsonValue,
} from '@repo/document-ops';
import {
  attachCompactHistoryRecorder,
  COMPACT_META_ENTITY,
  CompactDocument,
  CompactHistoryTarget,
  CompactTokenMirror,
  type DocumentChange,
} from '@repo/engine/compact';
import {
  CompactLoopbackServer,
  type CompactTransport,
  type CompactTransportLink,
} from '../compact/CompactLoopback';
import {
  CompactWorkspacePages,
  compactPageGroupStorage,
} from '../compact/CompactWorkspacePages';
import {
  decodeCompactWorkspaceCapture,
  encodeCompactWorkspaceCapture,
  isCompactWorkspaceCapture,
} from '../compact/compactWorkspaceSnapshot';
import {
  CompactPersistence,
  compactResourcesDbName,
  compactWorkspaceDbName,
  type CompactStoredCursor,
} from '../persistence/CompactPersistence';
import {
  defaultWorkspaceBackend,
  type WorkspaceBackend,
} from './workspaceBackend';
import {
  attachYjsHistoryRecorder,
  mergeYjsTextChanges,
  YjsHistoryTarget,
} from '@repo/engine/history';
import { TokenThemeStore, TokenStore } from '@repo/engine/tokens';
import {
  CompactProgramRegistry,
  YjsProgramRegistry,
  type ProgramRegistry,
} from '@repo/engine/programs';
import {
  EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN,
  WorkspacePage,
} from './WorkspacePage';
import { createYjsRevision } from './yjsRevision';
import {
  isInternalPage,
  LIBRARY_PAGE_NAME,
  LibraryPageOperationError,
  type PageRole,
} from './pageRole';
import { WorkspacePages, type WorkspacePageRegistry } from './WorkspacePages';
import {
  WorkspacePageGroups,
  yjsPageGroupStorage,
} from './WorkspacePageGroups';
import {
  PluginDataStore,
  assertPluginDataRoot,
} from '../plugin-data/PluginDataStore';
import {
  createCacheScope,
  createRefCountedPool,
  decodeStoredImageRef,
  encodeStoredImageRef,
  isStoredImageKey,
  sha256,
} from '@repo/shared';
import {
  resolveWorkspaceImageStore,
  type WorkspaceImageStore,
} from './workspaceImageStore';
import {
  assertLocalMutationAllowed,
  hasUnpublishedTransactions,
  indexAfter,
  indexBetween,
  installLocalMutationGuard,
  SYS_NAME,
  SYS_VERSION,
  transact,
  type ComponentIndexReader,
  type LocalOrigin,
  type SceneChangeSource,
  type SceneChangeSourceKind,
  type SceneTransactionProvenance,
  textBodyStoreFor,
} from '@repo/engine/scene';
import { attachAtomic, awaitAttachedActions } from '../atomic/attachAtomic';
import { OutboundHold } from '../atomic/OutboundHold';
import { refreshPropertySourceDiagnostics } from '../operations/values/propagateValueSources';
import { assertCurrentWorkspaceSchemaVersion } from './workspaceSchema';
import {
  ACTIVE_MODES,
  COLLECTIONS,
  CANDIDATE_COMMITS,
  DESIGN_AGENT_COMMITS,
  FONT_BODIES,
  FONTS,
  IMAGES,
  META,
  MODES,
  PAGE_GROUPS,
  PAGES,
  PLUGIN_DATA,
  SETS,
  SET_STATUSES,
  PROGRAMS,
  TOKENS,
  META_BASE_FONT_SIZE,
  META_CREATED_AT,
  importedImagePlaceholderField,
  META_STORE_VERSION,
  META_UPDATED_AT,
  META_WORKSPACE_ID,
  META_WORKSPACE_NAME,
  bindWorkspaceRoots,
  inspectHydratedRootTypes,
  type WorkspaceRoots,
} from './workspaceRoots';
import { seedFreshWorkspace } from './seedWorkspace';
import { cloneYValue } from './pageClone';
import type { WriteSlices } from '../operations/writeInSlices';
import { compactFromWorkspaceDoc } from '../compact/compactFromWorkspace';
import { CURRENT_WORKSPACE_SCHEMA_VERSION } from './workspaceSchema';
import { PAGE_EMPTY_CANVAS_INTRO_PENDING } from './pageKeys';
import { initializeFreshPluginDataRoot } from '../plugin-data/PluginDataStore';
import { CommentStore, COMMENTS_ORIGIN } from '../comments/CommentStore';
import { assertHydratedWorkspaceSchema } from './hydratedWorkspaceSchema';
import { assertCompactSchema } from './open/assertCompactSchema';
import { LocalEditingSession } from './editingSessions';
import {
  buildPageStripEntries,
  flattenPageStrip,
  groupMembers,
  lastRootIndex,
  rootSiblings,
  type PageGroupColor,
  type PageStripAnchor,
  type PageStripEntry,
  type PageStripGroup,
} from './pageStripOrder';
import {
  isPreparedCandidateResourceBundle,
  withPreparedCandidateResourceBody,
  type PreparedCandidateResourceBundleV1,
} from '../operations/candidate/preparedCandidateResourceStore';

export interface WorkspaceDocOptions {
  readonly storage?: WorkspaceStorageBinding;
  /** Exact acquisition's resource owner; null explicitly keeps images in the document. */
  readonly imageStore?: WorkspaceImageStore | null;
  workspaceId: string;
  workspaceName?: string;
  /** Host-selected persistence identity, independent of the shared document id. */
  readonly cacheKey?: string;
  /**
   * Pin the underlying `Y.Doc`'s client id.
   *
   * **Test/measurement only.** Yjs assigns a random client id per document
   * instance by default, and that id reaches every CRDT item id it creates.
   * It is varint-encoded into every update, so ids of different magnitude
   * occupy different numbers of bytes. That randomness is required for real
   * usage: two collaborators sharing a client id would corrupt the CRDT.
   * Leave this undefined in production so every real client keeps a distinct
   * random id; only a deterministic harness (or a test asserting on exact
   * bytes) should ever set it.
   */
  readonly clientId?: number;
  /**
   * Consulted only when hydration finds an empty document. `'await-authority'`
   * defers the first-page seed until {@link WorkspaceDoc.completeFreshHydration}
   * says whether a server holds this document. Absent means seed.
   */
  readonly onFreshDocument?: () => Promise<WorkspaceFreshDocumentDecision>;
  /**
   * The store backing the document (see `workspaceBackend.ts`). Omitted: the
   * process default (`configureWorkspaceBackend`), `'yjs'` unless configured.
   */
  readonly backend?: WorkspaceBackend;
  /** Compact backend only. */
  readonly compact?: CompactWorkspaceOptions;
}

/** How a compact-backed document is opened and connected. */
export interface CompactWorkspaceOptions {
  /**
   * What sequences the document's batches (`CompactOutbox` / acknowledge /
   * reject / applyRemote). Omitted: a private trusting `CompactLoopbackServer`
   * that sequences every batch locally; the local mode while no server
   * speaks the batch protocol. Documents linked to one validating loopback
   * see each other's batches.
   */
  readonly transport?: CompactTransport;
  /**
   * A CDS2 snapshot to open (committed state). With persistence it is used
   * only when the durable copy is empty (or `replaceStored` supersedes it), and
   * is then stored as the copy's committed state.
   */
  readonly snapshot?: Uint8Array;
  /** The resource roots as one Yjs update, opened with `snapshot`. */
  readonly resources?: Uint8Array;
  /**
   * Persistence only: atomically supersede the durable copy after validation
   * (retaining recovery data) and open from `snapshot`; a server snapshot that
   * supersedes it (a refused cursor, a new generation).
   */
  readonly replaceStored?: boolean;
  /**
   * Batches to hold as pending over `snapshot` (this client's unanswered
   * edits carried across a snapshot reload of the same generation). Used
   * only when the document is opened from `snapshot`.
   */
  readonly pending?: readonly ClientBatch[];
  /**
   * Build every page's graph while opening (default). `false`: only the page
   * the editor opens first (`firstPageId`, else the first page in strip
   * order); the rest are built on first access or by `loadRemainingPages()`.
   */
  readonly eagerPages?: boolean;
  readonly firstPageId?: string | null;
}
export type WorkspaceFreshDocumentDecision = 'seed' | 'await-authority';

/** @internal Builds a document's `Undo` (test seam; see `__openFromUpdateForTesting`). */
export type WorkspaceUndoFactory = (
  trackedOrigin: object,
  binding: UndoHistoryBinding,
  ydoc: Y.Doc,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Yjs type variance.
  roots: ReadonlyMap<string, Y.AbstractType<any>>,
) => Undo;

/** The server answered for a document awaiting authority but supplied no state. */
export class WorkspaceAuthoritativeStateEmptyError extends Error {
  readonly code = 'AUTHORITATIVE_STATE_EMPTY' as const;

  constructor(workspaceId: string) {
    super(`Authoritative state for workspace ${workspaceId} is empty`);
    this.name = 'WorkspaceAuthoritativeStateEmptyError';
  }
}

/** An immutable, self-contained Yjs state capture suitable for rendering. */
export interface WorkspaceDocumentSnapshot {
  workspaceId: string;
  update: Uint8Array;
  revision: string;
  /** Replay the complete source head before schema conversion or runtime setup. */
  readonly updatesBeforeHydration?: readonly Uint8Array[];
}

/**
 * Exact font bytes plus the text tuple they satisfy. Font resource ids are
 * durable storage identities; renderers resolve the actual face by the tuple.
 */
export interface WorkspaceFontMetadata {
  id: string;
  family: string;
  weight: number;
  italic: boolean;
  subsetTag?: string;
  unicodeRanges?: readonly (readonly [number, number])[];
  axes?: Readonly<Record<string, number>>;
  bundled?: boolean;
  isFallback?: boolean;
}
export interface WorkspaceFontResource extends WorkspaceFontMetadata {
  bytes: Uint8Array;
}
/** @internal Freeze-safe metadata; physical bytes live as direct Yjs binary values. */
export interface WorkspaceStoredFontResource extends WorkspaceFontMetadata {
  bodyKey: string;
}
function fontMetadata(resource: WorkspaceFontMetadata): WorkspaceFontMetadata {
  return {
    id: resource.id,
    family: resource.family,
    weight: resource.weight,
    italic: resource.italic,
    ...(resource.subsetTag === undefined
      ? {}
      : { subsetTag: resource.subsetTag }),
    ...(resource.unicodeRanges === undefined
      ? {}
      : {
          unicodeRanges: resource.unicodeRanges.map(
            ([from, to]) => [from, to] as const,
          ),
        }),
    ...(resource.axes === undefined ? {} : { axes: { ...resource.axes } }),
    ...(resource.bundled === undefined ? {} : { bundled: resource.bundled }),
    ...(resource.isFallback === undefined
      ? {}
      : { isFallback: resource.isFallback }),
  };
}

/** Exact image bytes keyed by their caller-owned durable id. */
export interface WorkspaceImageResource {
  id: string;
  bytes: Uint8Array;
}

/**
 * Binary cache entries staged for one atomic document operation.
 *
 * The registries deliberately remain outside normal undo. A successful action therefore keeps
 * these bytes after Cmd+Z, while a failed action restores the exact entries that existed before
 * the first staged write.
 */
export interface WorkspaceBinaryResourceBundle {
  readonly fonts: readonly WorkspaceFontResource[];
  readonly images: readonly WorkspaceImageResource[];
}

/** @internal Observable only through the test-only WorkspaceTesting seam. */
export interface WorkspaceRuntimeAttachmentState {
  pageObserverAttached: boolean;
  undoInitialized: boolean;
  tokenStoreInitialized: boolean;
}

let nextInstanceId = 0;
const IMPORTED_IMAGE_ORIGIN = Symbol('imported-image-resources');
/** Agent writes carry descriptive scene provenance and never register with user history. */
export const AGENT_WRITE_ORIGIN = { kind: 'agent' } as const;

const DRAG_ORIGIN: LocalOrigin = { kind: 'drag' };
/** Seeding writes of a compact document: never tracked by history. */
const COMPACT_BOOTSTRAP_ORIGIN: LocalOrigin = { kind: 'bootstrap' };

/** What a compact document is rebuilt from (a stored copy, a capture). */
interface CompactSource {
  readonly snapshot: Uint8Array | null;
  readonly revision?: string | null;
  readonly log?: readonly {
    readonly seq: number;
    readonly batch: import('@repo/document-ops').ClientBatch;
  }[];
  readonly pending?: readonly import('@repo/document-ops').ClientBatch[];
}

function prepareFontWrite(resource: WorkspaceFontResource) {
  const shared = verifiedSourceFontBody(resource);
  return {
    metadata: fontMetadata(resource),
    bodyKey: shared?.digest ?? `font-id:${resource.id}`,
    body: shared ?? new Uint8Array(resource.bytes),
  };
}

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
 * second open) reuses the same instance, preventing the worse failure
 * mode where UI hooks bind to one graph while writes land on another.
 */
const NO_PERSISTENCE_STATUS: WorkspaceWriteStatus = Object.freeze({
  phase: 'ready',
  pendingBytes: 0,
  error: null,
});
const docPool = createRefCountedPool<WorkspaceDoc>();

/** See {@link WorkspaceDoc.holdAction}. */
export interface HeldAction {
  /** Write as the action, outside the action queue. */
  write(fn: () => void): void;
  /** Land what was written as one undo entry; false when nothing was. */
  commit(): boolean;
  /** End without an entry: what was written stays, outside history. */
  discard(): void;
}

export class WorkspaceDoc {
  readonly ydoc: Y.Doc;
  readonly valueSourceIndex: ValueSourceIndex;
  readonly propertySourceDiagnostics: PropertySourceDiagnostics;
  readonly componentRegistry: ComponentRegistry;
  /** @internal Yjs node ownership behind `createNodePageLookup`. */
  readonly nodePageIndex: NodePageIndex;
  /** Graph → owning page, verified on every hit (WeakMap keyed by the graph). */
  private readonly pageByGraph = new WeakMap<object, WorkspacePage>();
  /** Engine-facing read-only component lookup capability. */
  get componentIndex(): ComponentIndexReader {
    return this.componentRegistry;
  }
  private _tokenStore: TokenStore | null = null;
  private _tokenThemeStore: TokenThemeStore | null = null;
  private _pluginData: PluginDataStore | null = null;
  private _programs: (ProgramRegistry & { destroy(): void }) | null = null;
  private _comments: CommentStore | null = null;
  /** Canonical runtime store is unavailable until hydration + schema gating finish. */
  get tokenStore(): TokenStore {
    if (!this._tokenStore) {
      throw new Error(
        'WorkspaceDoc tokenStore is unavailable before schema initialization',
      );
    }
    return this._tokenStore;
  }
  /** The file-level program definitions program fills and effects name. */
  get programs(): ProgramRegistry {
    if (!this._programs) {
      throw new Error(
        'WorkspaceDoc programs are unavailable before schema initialization',
      );
    }
    return this._programs;
  }
  get tokenThemeStore(): TokenThemeStore {
    if (!this._tokenThemeStore) {
      throw new Error(
        'WorkspaceDoc tokenThemeStore is unavailable before schema initialization',
      );
    }
    return this._tokenThemeStore;
  }
  get pluginData(): PluginDataStore {
    if (!this._pluginData)
      throw new Error(
        'WorkspaceDoc pluginData is unavailable before schema initialization',
      );
    return this._pluginData;
  }
  /** Comment threads pinned on this document's pages; never part of Undo. */
  get comments(): CommentStore {
    if (!this._comments)
      throw new Error(
        'WorkspaceDoc comments are unavailable before schema initialization',
      );
    return this._comments;
  }

  /** Run a labeled atomic action; see `src/atomic/attachAtomic.ts`. The
   *  real implementation is installed by `attachAtomic(this)` after the
   *  schema gate succeeds. The placeholder below catches the corner case where
   *  a caller tries to call `.atomic(...)` before initialization completed:
   *  surfacing a diagnosable error instead of `this.atomic is not a function`.
   *
   *  ISOLATE by default: `AtomicContext` brackets every action with
   *  `stopCapturing()` (open + commit) → exactly one undo entry, never merged
   *  with neighbours. This is the ONLY tracked write path for user actions:
   *  discrete edits (typed field commits, menu actions) and, via the
   *  batch-on-release `LiveEditSession` primitive (product `useLiveEditSession` +
   *  the renderer gestures), the single commit that lands a whole drag gesture
   *  as one entry.
   *
   *  COALESCE (time-adjacent tracked writes folding into one entry inside
   *  HistoryManager's `CAPTURE_TIMEOUT`) = this MINUS the stopCapturing boundary. The only
   *  coalescing writer is per-keystroke text typing, via a tracked `ySyncPlugin`
   *  origin (`currentDoc.ts`): NOT this method. `atomic` need not expose the
   *  choice; a first non-text coalesce caller ⇒ add an optional
   *  `{ capture?: 'isolate' | 'coalesce' }` (default `'isolate'`), non-breaking. */
  atomic: <T>(label: string, fn: () => T | Promise<T>) => Promise<T> = () => {
    throw new Error(
      'WorkspaceDoc.atomic invoked before attachAtomic: likely a constructor-ordering bug',
    );
  };

  /** @internal Registers compensation for metadata outside the undo scope.
   * The callback runs only when the current atomic action rolls back. Returns
   * false when no atomic action is active, before the callback can be lost. */
  registerAtomicRollback: (callback: () => void) => boolean = () => false;

  /** Run an async write that should NOT appear in the undo stack: the async,
   *  untracked counterpart of `ephemeralLive` (which is sync-only). All
   *  Yjs writes inside `fn` (including SceneGraph mutations that would
   *  normally route through the tracked WorkspaceDoc origin) are made
   *  untracked for the duration of the call, so history records no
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
      'WorkspaceDoc.ephemeral invoked before attachAtomic: likely a constructor-ordering bug',
    );
  };

  /**
   * Write one action over time, in the background, that enters history only
   * when it lands: writes through `write` are authored, never wait behind
   * other actions and touch neither undo stack; `commit` pushes them as one
   * entry labelled `label`, above whatever landed meanwhile.
   */
  holdAction(label: string): HeldAction {
    const writeOrigin: LocalOrigin = Object.freeze({
      kind: 'local',
      label,
      host: this,
    });
    const history = this.undo.holdAction(writeOrigin);
    const releaseGeometry = this.registerAuthoredGeometryOrigin(writeOrigin);
    let open = true;
    const close = () => {
      if (!open) return;
      open = false;
      releaseGeometry();
    };
    return {
      write: (fn) => {
        if (!open) throw new Error('The held action has ended');
        this.writeAs(writeOrigin, fn);
      },
      commit: () => {
        const landed = history.commit();
        close();
        return landed;
      },
      discard: () => {
        history.discard();
        close();
      },
    };
  }

  /** Authored by the user, never tracked: see {@link writeOutsideHistory}. */
  private readonly outsideHistoryOrigin: LocalOrigin = Object.freeze({
    kind: 'local',
    host: this,
  });

  /**
   * Write as the user (authored, checked like any edit) without an undo
   * entry: no undo or redo takes these writes back or brings them back.
   */
  writeOutsideHistory(fn: () => void): void {
    this.outsideHistoryGeometry ??= this.registerAuthoredGeometryOrigin(
      this.outsideHistoryOrigin,
    );
    this.writeAs(this.outsideHistoryOrigin, fn);
  }
  private outsideHistoryGeometry: (() => void) | null = null;

  /** Authored by the user: see {@link writeFollowingUp}. */
  private readonly followUpOrigin: LocalOrigin = Object.freeze({
    kind: 'local',
    host: this,
  });

  /** Write as the user completing an edit just made: undoing that edit undoes this too. */
  writeFollowingUp(fn: () => void): void {
    if (!this.followUpGeometry) {
      this.undo.addFollowUpOrigin(this.followUpOrigin);
      this.followUpGeometry = this.registerAuthoredGeometryOrigin(
        this.followUpOrigin,
      );
    }
    this.writeAs(this.followUpOrigin, fn);
  }
  private followUpGeometry: (() => void) | null = null;

  /**
   * Keep these nodes out of history until the returned release: no write to
   * them, by anyone, on any page, enters an undo entry.
   */
  keepNodesOutOfHistory(nodeIds: readonly string[]): () => void {
    return this.undo.keepNodesOutOfHistory(nodeIds);
  }

  private writeAs(origin: LocalOrigin, fn: () => void): void {
    if (this.compactDoc) this.compactDoc.transact(origin, fn);
    else transact(this.ydoc, origin, fn);
  }

  /** Mint an opaque receipt for the exact history item owned by `origin`. */
  createHistoryReceipt(origin: LocalOrigin): HistoryReceipt {
    return this.undo.createHistoryReceipt(origin, (effect) =>
      this.ephemeralLive(effect),
    );
  }

  private _undo: Undo | null = null;
  private undoFactory: WorkspaceUndoFactory | null = null;
  /** Undo history. Available after the constructor returns; during
   *  bootstrap (before the manager is built), reads throw. */
  get undo(): Undo {
    if (!this._undo) {
      throw new Error('WorkspaceDoc.undo accessed before initialization');
    }
    return this._undo;
  }

  /**
   * Pages manager: owns the live pages map, the registry-level + per-page
   * observers, and page-list fan-out. The public page methods below are thin
   * delegators. Constructed in the constructor (with a late-bound `yPages`
   * accessor) so it always exists, before schema init its pages map is empty
   * and a CRUD call throws through the accessor's `requireRoots`, exactly as
   * the in-doc version did.
   */
  private _pages: WorkspacePageRegistry;
  private _pageGroups: WorkspacePageGroups;
  /** The store backing this document. */
  readonly backend: WorkspaceBackend;
  /** Compact backend: the document, its token mirror and transport link. */
  private compactDoc: CompactDocument | null = null;
  private readonly yjsOutboundHold = new OutboundHold();
  private tokenMirror: CompactTokenMirror | null = null;
  private compactLink: CompactTransportLink | null = null;
  private compactPersistence: CompactPersistence | null = null;
  private compactStoredCursor: CompactStoredCursor | null = null;
  private readonly compactOptions: CompactWorkspaceOptions;
  private compactCleanups: Array<() => void> = [];
  private readonly cacheScope = createCacheScope();
  private readonly yjsRevision: ReturnType<typeof createYjsRevision>;
  private readonly stripEntriesCache = this.cacheScope.slot<
    readonly PageStripEntry[] | null
  >(null);
  private readonly orderedPagesCache = this.cacheScope.slot<
    readonly WorkspacePage[] | null
  >(null);
  /** `getUserPageStripEntries` of the strip it was derived from (cleared with the scope). */
  private readonly userStripCache = this.cacheScope.slot<{
    readonly source: readonly PageStripEntry[];
    readonly entries: readonly PageStripEntry[];
  } | null>(null);
  /** `getUserPages` of the page list it was derived from (cleared with the scope). */
  private readonly userPagesCache = this.cacheScope.slot<{
    readonly source: readonly WorkspacePage[];
    readonly pages: readonly WorkspacePage[];
  } | null>(null);
  private stripCacheCleanup: Array<() => void> = [];
  private undoDiagnosticsCleanup: (() => void) | null = null;
  private historyRecorderCleanup: (() => void) | null = null;
  private roots: WorkspaceRoots | null = null;
  private get yMeta(): Y.Map<unknown> {
    return this.requireRoots().meta;
  }
  private get yPages(): Y.Map<Y.Map<unknown>> {
    return this.requireRoots().pages;
  }
  private get yPageGroups(): Y.Map<Y.Map<unknown>> {
    return this.requireRoots().pageGroups;
  }
  private get ySets(): Y.Map<Y.Map<unknown>> {
    return this.requireRoots().sets;
  }
  private get yTokens(): Y.Map<Y.Map<unknown>> {
    return this.requireRoots().tokens;
  }
  private get yTokenThemes(): Y.Map<Y.Map<unknown>> {
    return this.requireRoots().modes;
  }
  private get yTokenThemeGroups(): Y.Map<Y.Map<unknown>> {
    return this.requireRoots().collections;
  }
  private get yActiveTokenThemes(): Y.Map<string> {
    return this.requireRoots().activeModes;
  }
  private get ySetStatuses(): Y.Map<string> {
    return this.requireRoots().setStatuses;
  }
  private get yPrograms(): Y.Map<Y.Map<unknown>> {
    return this.requireRoots().programs;
  }
  /**
   * This view's text-editing target. Per-view UI state, deliberately NOT in
   * the Y.Doc: entering / exiting editing still gets an undo entry, carried
   * as a local history effect on that entry (see `Undo.recordLocalEffect`).
   */
  private readonly editingSession = new LocalEditingSession();
  /**
   * Document image registry: content-hash → raw image bytes. Populated by the
   * plugin facade's `createImage` and by importers, and read by the
   * renderer to resolve an `ImagePaint`'s `imageHash` to a texture. Bytes are
   * stored as a plain `Uint8Array`, which Yjs persists/syncs natively. Minimal
   * by design: no eviction / GC; the hash is computed by the caller.
   */
  private get yImages(): Y.Map<Uint8Array> {
    return this.requireRoots().images;
  }
  /** Logical font tuple metadata; raw bodies live separately in `yFontBodies`. */
  private get yFonts(): Y.Map<WorkspaceStoredFontResource> {
    return this.requireRoots().fonts;
  }
  /** Opaque body key → direct Yjs binary value, kept out of the metadata freeze walk. */
  private get yFontBodies(): Y.Map<Uint8Array> {
    return this.requireRoots().fontBodies;
  }
  private get yPluginData(): Y.Map<unknown> {
    return this.requireRoots().pluginData;
  }
  private get yComments(): Y.Map<unknown> {
    return this.requireRoots().comments;
  }
  private readonly workspaceId: string;
  readonly cacheKey: string | undefined;
  private readonly workspaceName: string;
  /** `true` when the shared document pool owns this instance's lifecycle. */
  private readonly pooled: boolean;
  private persistence?: WorkspacePersistenceProvider;
  private snapshotSchemaUpgraded = false;
  /** @internal Snapshot factories report conversion without decoding the source twice. */
  get schemaUpgradedDuringHydration(): boolean {
    return this.snapshotSchemaUpgraded;
  }
  private readonly persistencePoolKey: string;
  private destroyed = false;
  private readonly authoredGeometryOrigins = new Map<
    LocalOrigin,
    Set<object>
  >();

  /** Register the actual origin while its authored atomic scope is open. */
  registerAuthoredGeometryOrigin(origin: LocalOrigin): () => void {
    const registration = {};
    const registrations =
      this.authoredGeometryOrigins.get(origin) ?? new Set<object>();
    registrations.add(registration);
    this.authoredGeometryOrigins.set(origin, registrations);
    return () => {
      registrations.delete(registration);
      if (!registrations.size) this.authoredGeometryOrigins.delete(origin);
    };
  }

  /**
   * The provenance behind every change source this document classified.
   * Weak: a source lives only as long as a subscriber retains it.
   */
  private readonly classifiedProvenance = new WeakMap<
    SceneChangeSource,
    SceneTransactionProvenance
  >();

  /**
   * Classify one transaction into the engine's change-source vocabulary. This
   * document owns its origins, so it is the one place they are interpreted:
   * installed on every page's SceneGraph, and published to causal subscribers
   * in place of the raw origin. `local-authored` is granted only by identity
   * (this document, the ProseMirror binding, a registered open action scope);
   * `bootstrap` / `agent` are read off the origin's declared kind and are
   * descriptive only. They grant nothing.
   */
  readonly classifyChangeSource = (
    transaction: SceneTransactionProvenance,
  ): SceneChangeSource => {
    const { local, origin } = transaction;
    const declared =
      typeof origin === 'object' && origin !== null
        ? (origin as Partial<LocalOrigin>).kind
        : undefined;
    // An agent's update arrives through `applyUpdate`, which marks it non-local.
    const kind: SceneChangeSourceKind = !local
      ? declared === 'agent'
        ? 'agent'
        : 'remote'
      : origin === this ||
          origin === ySyncPluginKey ||
          this.authoredGeometryOrigins.has(origin as LocalOrigin)
        ? 'local-authored'
        : this._undo !== null && this._undo.isHistoryOrigin(origin)
          ? 'local-undo'
          : declared === 'bootstrap'
            ? 'bootstrap'
            : declared === 'agent'
              ? 'agent'
              : 'local-derived';
    const source: SceneChangeSource = { kind };
    this.classifiedProvenance.set(source, {
      local,
      origin,
    });
    return source;
  };

  /**
   * Capture exact local authorship of a change this document classified;
   * retain only document lifetime after the scope closes. The check is made
   * against the transaction's actual origin at capture time, not against the
   * reported kind, so a source from another document (or one whose action
   * scope has since closed) grants nothing.
   */
  captureAuthoredGeometrySource(
    source: SceneChangeSource,
  ): (() => boolean) | null {
    const provenance = this.classifiedProvenance.get(source);
    if (this.destroyed || !provenance?.local) return null;
    const origin = provenance.origin;
    if (
      origin !== this &&
      (this._undo === null || !this._undo.isHistoryOrigin(origin)) &&
      origin !== ySyncPluginKey &&
      !this.authoredGeometryOrigins.has(origin as LocalOrigin)
    )
      return null;
    return () => !this.destroyed;
  }

  private runtimeInitialized = false;
  private readonly onFreshDocument: WorkspaceDocOptions['onFreshDocument'];
  private awaitingAuthority = false;
  private freshCompletion: Promise<void> | null = null;
  private readonly hydration = createDeferred();
  private readonly revisionListeners = new Set<() => void>();
  private revisionObserverAttached = false;
  private readonly afterRevisionTransaction = (transaction: Y.Transaction) => {
    if (transaction.origin === EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN) return;
    const compact = this.compactDoc;
    if (compact) {
      // An empty resource transaction (a compact undo opens one) changed nothing.
      if (transaction.changed.size === 0) return;
      // Nested in a compact transaction: one notification for both, when the
      // compact change publishes (or, if it wrote nothing, right after).
      if (compact.inTransaction) {
        if (this.resourceRevisionDeferred) return;
        this.resourceRevisionDeferred = true;
        queueMicrotask(() => {
          if (!this.resourceRevisionDeferred) return;
          this.resourceRevisionDeferred = false;
          this.notifyRevision();
        });
        return;
      }
    }
    this.notifyRevision();
  };
  private resourceRevisionDeferred = false;
  private readonly afterRevisionChange = (change: DocumentChange) => {
    if (change.provenance.origin === EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN)
      return;
    this.resourceRevisionDeferred = false;
    this.notifyRevision();
  };
  private detachCompactRevision: (() => void) | null = null;
  private notifyRevision(): void {
    for (const listener of [...this.revisionListeners]) listener();
  }
  /** Owner: this document; valid while both chains read the same; one entry. */
  private readonly compactRevisionCache = this.cacheScope.slot<{
    compact: string;
    resources: string;
    revision: string;
  } | null>(null);
  private preparedCandidateResources: PreparedCandidateResourceBundleV1 | null =
    null;

  /** Stable identity of the open workspace. */
  get id(): string {
    return this.workspaceId;
  }

  /**
   * Identity of THIS in-memory instance, distinct from every other instance
   * in the process, including a later acquisition of the same workspace.
   * Use it to key per-instance UI (a remount on document switch) instead of
   * reaching for the underlying store's client id.
   */
  readonly instanceId = `workspace-instance-${(nextInstanceId += 1)}`;

  /**
   * The workspace's stored identity metadata, as the document itself records
   * it. Missing fields read as `''` / `'Untitled'`.
   */
  getWorkspaceMeta(): { workspaceId: string; workspaceName: string } {
    const meta = this.roots?.meta ?? this.ydoc.share.get(META);
    const compact = this.compactDoc;
    const read = (key: string) =>
      compact
        ? (compact.get('meta', COMPACT_META_ENTITY, key) as unknown)
        : meta instanceof Y.Map
          ? (meta.get(key) as unknown)
          : undefined;
    const workspaceId = read(META_WORKSPACE_ID);
    const workspaceName = read(META_WORKSPACE_NAME);
    return {
      workspaceId: typeof workspaceId === 'string' ? workspaceId : '',
      workspaceName:
        typeof workspaceName === 'string' ? workspaceName : 'Untitled',
    };
  }

  /**
   * Install the host's permission decision for local mutations of THIS
   * document: every guarded write (scene, tokens, plugin data, atomic
   * actions, undo/redo) calls `assert` first and is refused when it throws.
   * Remote updates and atomic rollback are exempt. Replaces any previous
   * guard; the returned function removes this one if it is still installed.
   */
  installLocalMutationGuard(assert: () => void): () => void {
    // Compact: the document's own writes consult the resource Y.Doc's guard
    // (installed in `attachCompactDocument`); the token mirror is a second
    // Y.Doc the TokenStore writes through.
    const mirror = this.tokenMirror;
    const removeMirror = mirror
      ? installLocalMutationGuard(mirror.ydoc, assert)
      : null;
    const remove = installLocalMutationGuard(this.ydoc, assert);
    return () => {
      remove();
      removeMirror?.();
    };
  }

  /**
   * The compact document behind a compact-backed workspace (`null` for Yjs):
   * the transport seam (`acknowledge` / `reject` / `applyRemote` /
   * `resendPending`) and diagnostics.
   */
  get compactDocument(): CompactDocument | null {
    return this.compactDoc;
  }

  /**
   * @internal Hold this document's outbound changes for one atomic action:
   * everything it writes reaches the transport as one batch on release. The
   * compact store coalesces its own batches; on Yjs the hold is a signal the
   * realtime client reads ({@link outboundHeld}, {@link onOutboundRelease})
   * to publish the action's updates as one merged update.
   */
  holdOutboundForAtomic(
    scope?: AtomicHistoryScope,
  ): (outcome?: 'rollback') => void {
    if (!this.compactDoc) return this.yjsOutboundHold.hold();
    return this.compactDoc.holdOutbound(
      scope
        ? (origin) => {
            if (origin === EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN)
              return 'derived';
            return scope.history.members.has(origin) ||
              this.undo.isHistoryOrigin(origin)
              ? 'action'
              : 'independent';
          }
        : undefined,
    );
  }

  /** @internal True while an atomic action holds this Yjs document's outbound updates. */
  get outboundHeld(): boolean {
    return this.yjsOutboundHold.held;
  }

  /** @internal Runs `listener` each time the last Yjs outbound hold is released. */
  onOutboundRelease(listener: () => void): () => void {
    return this.yjsOutboundHold.onRelease(listener);
  }

  /**
   * Compact backend with lazy pages: build the graphs of pages not built yet,
   * one per host yield. Resolves at once for eager or Yjs documents.
   */
  loadRemainingPages(): Promise<void> {
    if (!(this._pages instanceof CompactWorkspacePages))
      return Promise.resolve();
    return this._pages.loadRemainingPages(
      () => new Promise((resolve) => setTimeout(resolve, 0)),
    );
  }

  /** Whether `destroy()` has begun: from then on no listener of {@link subscribeDestroyed} is late. */
  get isDestroyed(): boolean {
    return this.destroyed;
  }

  /**
   * Notified once when this document's underlying store is destroyed: the
   * last step of `destroy()`. Returns an unsubscribe.
   */
  subscribeDestroyed(listener: () => void): () => void {
    const onDestroy = () => {
      this.ydoc.off('destroy', onDestroy);
      listener();
    };
    this.ydoc.on('destroy', onDestroy);
    return () => this.ydoc.off('destroy', onDestroy);
  }

  /**
   * Open a `WorkspaceDoc` backed by y-indexeddb. This is the canonical entry
   * point for production: persistence is always attached, the initial sync
   * is awaited, and the doc is seeded with a default page ONLY when the
   * underlying IDB is empty.
   *
   * Sequencing guarantee: construct → attach → wait for sync → seed-if-empty.
   * This prevents the duplicate-page bug where a constructor-time seed would
   * collide with persisted state on subsequent visits (amplified 2× under
   * React StrictMode effects).
   *
   * With `onFreshDocument` answering `'await-authority'`, an empty document
   * skips the seed and resolves still awaiting; `completeFreshHydration`
   * finishes it and `whenHydrated` reports completion.
   *
   * Tests that want an isolated, in-memory doc should use
   * `WorkspaceTesting.open(...)` from `@repo/workspace/testing`.
   */
  static open(opts: WorkspaceDocOptions): Promise<WorkspaceDoc> {
    if (opts.storage && opts.backend !== undefined && opts.backend !== 'yjs') {
      return Promise.reject(
        new WorkspacePersistenceError(
          'construction',
          new Error(
            'The Yjs storage binding cannot persist a compact document',
          ),
        ),
      );
    }
    return docPool.acquire(
      opts.storage
        ? `disk:${JSON.stringify([opts.storage.poolKey, opts.workspaceId])}`
        : workspaceDbName(opts.workspaceId, opts.cacheKey),
      async () => {
        const doc = new WorkspaceDoc(opts, true);
        try {
          if (doc.backend === 'compact')
            await doc.openCompactStorage(
              workspaceDbName(opts.workspaceId, opts.cacheKey),
            );
          else
            await doc.attachPersistence(
              workspaceDbName(opts.workspaceId, opts.cacheKey),
              opts.storage?.create,
            );
          await doc.initializeAfterHydration();
          return doc;
        } catch (error) {
          await doc.teardown(error);
          throw error;
        }
      },
    );
  }

  /**
   * Create an isolated production workspace with NO persistence and NO pool
   * membership: two `createEphemeral` calls for the same `workspaceId` yield
   * two independent documents, and `destroy()` tears the instance down at once
   * instead of handing it back to the pool's deferred release.
   *
   * This is what candidate execution runs its dry run on: an isolated clone
   * must never contend with the user's real document, nor attach IndexedDB.
   * The caller owns the lifecycle: `destroy()` must be called explicitly.
   */
  static async createEphemeral(
    opts: WorkspaceDocOptions,
  ): Promise<WorkspaceDoc> {
    const doc = new WorkspaceDoc(opts, false);
    try {
      if (doc.backend === 'compact') {
        if (opts.compact?.resources)
          Y.applyUpdate(doc.ydoc, opts.compact.resources.slice());
        await doc.attachCompactDocument({
          snapshot: opts.compact?.snapshot ?? null,
          pending: opts.compact?.pending,
        });
      }
      await doc.initializeAfterHydration();
      return doc;
    } catch (error) {
      await doc.teardown(error);
      throw error;
    }
  }

  /**
   * Rebuild a fully initialized, unpersisted document from a state capture.
   * The update is applied before schema validation and runtime attachment, so
   * the clone follows the same hydration path as a persisted document without
   * joining the shared pool or opening an IndexedDB provider.
   */
  static async createEphemeralFromSnapshot(
    snapshot: WorkspaceDocumentSnapshot,
    options: Pick<WorkspaceDocOptions, 'imageStore'> = {},
  ): Promise<WorkspaceDoc> {
    if (isCompactWorkspaceCapture(snapshot.update)) {
      if (snapshot.updatesBeforeHydration?.length)
        throw new Error('Compact captures cannot hydrate Yjs trailing updates');
      const capture = decodeCompactWorkspaceCapture(snapshot.update);
      const doc = new WorkspaceDoc(
        {
          workspaceId: snapshot.workspaceId,
          backend: 'compact',
          imageStore: options.imageStore,
        },
        false,
      );
      try {
        Y.applyUpdate(doc.ydoc, capture.resources.slice());
        await doc.attachCompactDocument({
          snapshot:
            capture.committed.byteLength > 0 ? capture.committed.slice() : null,
          pending: capture.pending,
        });
        await doc.initializeAfterHydration();
        return doc;
      } catch (error) {
        await doc.teardown(error);
        throw error;
      }
    }
    const doc = new WorkspaceDoc(
      {
        workspaceId: snapshot.workspaceId,
        backend: 'yjs',
        imageStore: options.imageStore,
      },
      false,
    );
    try {
      Y.applyUpdate(doc.ydoc, snapshot.update.slice());
      for (const update of snapshot.updatesBeforeHydration ?? [])
        Y.applyUpdate(doc.ydoc, update.slice());
      await doc.initializeAfterHydration();
      return doc;
    } catch (error) {
      await doc.teardown(error);
      throw error;
    }
  }

  /**
   * Convert an open Yjs-backed document into an isolated, unpersisted
   * compact-backed one (`compactFromWorkspaceDoc`, the protocol migration
   * step): the scene, pages, groups and tokens become compact entities; the
   * resource roots (images, fonts, plugin data, ledgers) are copied into the
   * new document's resource Y.Doc. The source is left untouched.
   */
  static async createCompactFromWorkspace(
    source: WorkspaceDoc,
    options: Omit<CompactWorkspaceOptions, 'snapshot'> = {},
  ): Promise<WorkspaceDoc> {
    if (source.backend !== 'yjs')
      throw new Error(
        'createCompactFromWorkspace: the source must be Yjs-backed',
      );
    const { state } = compactFromWorkspaceDoc(source);
    const doc = new WorkspaceDoc(
      { workspaceId: source.id, backend: 'compact', compact: options },
      false,
    );
    try {
      copyResourceRoots(source.ydoc, doc.ydoc);
      await doc.attachCompactDocument(encodeSnapshot(state), null);
      await doc.initializeAfterHydration();
      return doc;
    } catch (error) {
      await doc.teardown(error);
      throw error;
    }
  }

  /**
   * @internal
   *
   * Test-only factory. Attaches NO persistence: state lives in memory for
   * the instance's lifetime. Exposed publicly on the class solely because
   * it needs access to the private constructor; production code must NEVER
   * call this (it silently drops all user data on refresh).
   *
   * Import `WorkspaceTesting` from `@repo/workspace/testing` and call its
   * `.open(...)`: the subpath export keeps test-only usage visible in
   * imports and lintable.
   */
  static async __openInMemoryForTesting(
    opts: WorkspaceDocOptions,
  ): Promise<WorkspaceDoc> {
    const doc = new WorkspaceDoc(opts);
    try {
      if (doc.backend === 'compact') {
        if (opts.compact?.resources)
          Y.applyUpdate(doc.ydoc, opts.compact.resources.slice());
        await doc.attachCompactDocument({
          snapshot: opts.compact?.snapshot ?? null,
          pending: opts.compact?.pending,
        });
      }
      await doc.initializeAfterHydration();
      return doc;
    } catch (error) {
      await doc.teardown(error);
      throw error;
    }
  }

  /**
   * @internal Test seam that mirrors a persistence update arriving after
   * construction. `undoFactory` replaces the document's `Undo` (the
   * differential history test's `Y.UndoManager` oracle); production never
   * passes one.
   */
  static async __openFromUpdateForTesting(
    opts: WorkspaceDocOptions,
    update: Uint8Array,
    undoFactory: WorkspaceUndoFactory | null = null,
  ): Promise<WorkspaceDoc> {
    const doc = new WorkspaceDoc(opts);
    doc.undoFactory = undoFactory;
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
    doc.ydoc.on('destroy', () => {
      ydocDestroyed = true;
    });
    let error: unknown;
    try {
      await doc.attachPersistence(
        workspaceDbName(opts.workspaceId, opts.cacheKey),
        factory,
      );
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
      stateVectorChanged: !uint8ArraysEqual(
        beforeStateVector,
        afterStateVector,
      ),
    };
  }

  /**
   * Low-level constructor. Prefer `WorkspaceDoc.open(...)`: it handles
   * seeding and persistence lifecycle correctly.
   *
   * Direct construction yields an unseeded, schema-ungated doc. Async factory
   * initialization must complete before the instance can escape.
   *
   * `pooled` records whether this instance is owned by the shared document
   * pool, which decides how `destroy()` releases it.
   */
  /** Holds SHA-256-keyed image bytes outside the document, when the host installed one. */
  private readonly imageStore: WorkspaceImageStore | null;

  private constructor(opts: WorkspaceDocOptions, pooled = false) {
    this.pooled = pooled;
    this.backend =
      opts.backend ?? (opts.storage ? 'yjs' : defaultWorkspaceBackend());
    this.compactOptions = opts.compact ?? {};
    this.ydoc = new Y.Doc();
    this.yjsRevision = createYjsRevision(this.ydoc, this.cacheScope);
    if (opts.clientId !== undefined) {
      // `clientID` is a mutable instance property Yjs assigns randomly in
      // its constructor body, not a `DocOpts` constructor field, so pinning
      // it means reassigning it here, before this constructor returns and
      // before any CRDT item is created, so the pinned id is baked into
      // every item this document ever produces.
      this.ydoc.clientID = opts.clientId;
    }
    this.workspaceId = opts.workspaceId;
    this.imageStore =
      opts.imageStore === undefined
        ? resolveWorkspaceImageStore(opts.workspaceId)
        : opts.imageStore;
    this.cacheKey = opts.cacheKey;
    this.persistencePoolKey = opts.storage
      ? `disk:${JSON.stringify([opts.storage.poolKey, opts.workspaceId])}`
      : workspaceDbName(opts.workspaceId, opts.cacheKey);
    this.workspaceName = opts.workspaceName ?? 'Untitled';
    this.onFreshDocument = opts.onFreshDocument;
    // Observed so a document destroyed while awaiting never reports unhandled.
    this.hydration.promise.catch(() => undefined);

    this.propertySourceDiagnostics = new PropertySourceDiagnostics();
    this.valueSourceIndex = new ValueSourceIndex(
      this.propertySourceDiagnostics,
    );
    this.componentRegistry = new ComponentRegistry();
    this.nodePageIndex = new NodePageIndex(
      this.ydoc,
      () => this.getPages(),
      () => this._pageGroups.readGroups(),
    );
    // The `yPages` registry is bound after schema hydration, so hand the
    // manager a late-bound accessor rather than the Y.Map itself.
    this._pages = new WorkspacePages(this, () => this.yPages);
    this._pageGroups = new WorkspacePageGroups(
      yjsPageGroupStorage(
        this.ydoc,
        this,
        () => this.yPageGroups,
        () => this.yPages,
      ),
    );

    // IMPORTANT: we do NOT seed the doc in the constructor. Seeding must
    // happen AFTER `attachPersistence` has synced the IndexedDB state, so
    // that constructor-time seeding doesn't collide with persisted pages
    // and produce duplicates on subsequent visits (each visit would add a
    // fresh seed page UUID on top of the persisted ones, then Yjs merges
    // both, leading to N+1 pages per visit, plus 2× under React StrictMode).
    //
    // Cold-start callers without persistence still enter through the async
    // factory so the schema gate completes before the instance escapes.
  }

  /**
   * Bind an IndexedDB provider. Resolves when initial sync is done.
   * Construction and synchronization failures reject the open operation so
   * callers never receive a document that silently fell back to memory only.
   *
   * Private: call `WorkspaceDoc.open({ ..., cacheKey })`
   * instead. The open-time factory guarantees correct sequencing of
   * construct → attach → sync → seed.
   */
  private async attachPersistence(
    dbName: string,
    factory: WorkspacePersistenceFactory = (name, doc) =>
      new Persistence(name, doc),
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

  /** Host resource ownership joins the same durable prefix as the edit that uses it. */
  setPersistencePreparation(
    preparation: WorkspaceCommitPreparation | undefined,
  ): void {
    this.persistence?.setCommitPreparation?.(preparation);
  }
  async preparePersistenceCommit(): Promise<void> {
    await this.persistence?.prepareCommit?.('atomic');
  }
  assertPersistenceCapacity(bytes: number): void {
    this.persistence?.assertCanCaptureBytes?.(bytes);
  }
  /** @internal Check the physical bytes new binary registrations would write. */
  assertBinaryResourceCapacity(resources: WorkspaceBinaryResourceBundle): void {
    const admittedDigests = new Set<string>();
    let bytes = 0;
    for (const font of resources.fonts) {
      const body = verifiedSourceFontBody(font);
      if (body !== undefined) {
        if (
          admittedDigests.has(body.digest) ||
          this.yFontBodies.has(body.digest)
        )
          continue;
        admittedDigests.add(body.digest);
      }
      bytes += body?.byteLength ?? font.bytes.byteLength;
    }
    for (const image of resources.images) {
      // The external store owns its own write budget. Only a restored
      // placeholder can add a small reference to the document itself.
      if (this.imageStore && isStoredImageKey(image.id)) {
        if (this.isImportedImagePlaceholder(image.id, 'required'))
          bytes += encodeStoredImageRef(image.id).byteLength;
      } else bytes += image.bytes.byteLength;
    }
    this.assertPersistenceCapacity(bytes);
  }
  hasActiveAtomicScope(): boolean {
    return false;
  }
  /** Internal storage barrier; the editor saves continuously. */
  async flushPersistence(): Promise<void> {
    await this.compactPersistence?.flush();
    await this.persistence?.flush();
  }
  /** A large received write still appends durably while its checkpoint waits. */
  deferJournalCompaction(): (() => void) | undefined {
    return this.persistence?.deferCompaction?.();
  }
  /** @internal The atomic owner places the durable decision before publication. */
  beginPersistenceAtomic(operationId: string): void {
    this.persistence?.beginAtomic(operationId);
  }
  /** @internal */
  async finishPersistenceAtomic(
    operationId: string,
    outcome: 'commit' | 'rollback',
  ): Promise<WorkspaceWriteReceipt | null> {
    return (await this.persistence?.finishAtomic(operationId, outcome)) ?? null;
  }
  /** Verified records this doc was opened from can seed one replica of it as it is now. */
  takeOpeningRecords(): readonly Uint8Array[] | null {
    return this.destroyed || this.backend !== 'yjs'
      ? null
      : (this.persistence?.takeOpeningRecords?.() ?? null);
  }
  get persistenceDurability(): 'browser' | 'disk' {
    return this.persistence?.durability ?? 'browser';
  }
  getPersistenceSnapshot(): WorkspaceWriteStatus {
    return this.persistence?.getSnapshot() ?? NO_PERSISTENCE_STATUS;
  }
  subscribePersistence(listener: () => void): () => void {
    return this.persistence?.subscribe(listener) ?? (() => {});
  }

  hasPersistence(): boolean {
    return !!this.persistence;
  }

  /** Stable identity used by owner-scoped capability checks. */
  getWorkspaceId(): string {
    return this.workspaceId;
  }

  /**
   * Run a write that should NOT appear in the undo stack. Used by live-preview
   * gesture ticks (drag/resize) to mutate the scene graph every frame without
   * polluting history: the `drag` origin is never added to Undo's
   * tracked set, so the manager skips these transactions.
   *
   * On `pointerup`, the gesture pairs one `ephemeralLive(revert)` with
   * one `doc.atomic('Move', reapply)` to land the whole gesture as a
   * single A→B stack item.
   *
   * Yjs flattens nested transactions: inner `SceneGraph` mutations (which
   * themselves call `transact(ydoc, workspaceDoc, …)`) inherit the outermost
   * origin, so the `drag` tag propagates without the engine needing to know.
   */
  ephemeralLive(fn: () => void): void {
    // Compact: one untracked batch, still sent (a gesture preview and derived
    // geometry are document state every peer must converge on). Resource
    // writes made inside take the same origin (`resourceWriteOrigin`).
    if (this.compactDoc) this.compactDoc.transact(DRAG_ORIGIN, fn);
    else transact(this.ydoc, DRAG_ORIGIN, fn);
  }

  /**
   * Origin of a resource Y.Doc write: inside an open compact transaction its
   * origin (as Yjs flattens a nested transaction into the outer one), else
   * this document (tracked).
   */
  private resourceWriteOrigin(): unknown {
    const compact = this.compactDoc;
    return compact?.inTransaction ? compact.transactionOrigin : this;
  }

  /** A storage transaction or its observers can still be updating derived views. */
  get hasUnpublishedChanges(): boolean {
    return (
      hasUnpublishedTransactions(this.ydoc) ||
      (this.compactDoc?.hasUnpublishedChanges ?? false)
    );
  }

  /**
   * A content-derived identity for the current document state.
   *
   * A Yjs snapshot is the state vector PLUS the delete set, which is exactly
   * what identifies a document state: every item any client has created, and
   * which of them are deleted. Its encoding is a few bytes for a fresh
   * document and a few kilobytes after heavy delete churn, always independent
   * of how much CONTENT the document holds, so this stays affordable on the
   * per-transaction path where a full `encodeStateAsUpdate` (megabytes once
   * images are registered) does not.
   *
   * Deliberately not the image content-hash: that digest answers "are these the
   * same bytes", which is a different question with a different migration cost;
   * a document revision must not be pinned to the image registry's key format.
   */
  getRevision(): string {
    const resources = this.yjsRevision.read();
    // Compact: the effective state's chain (committed batches, then pending)
    // with the resource Y.Doc's identity, both flat in document size.
    if (!this.compactDoc) return `yjs-state:${resources}`;
    const compact = this.compactDoc.revision;
    const cached = this.compactRevisionCache.current;
    if (cached?.compact === compact && cached.resources === resources)
      return cached.revision;
    const revision = `compact-state:${sha256(`${compact}\u0000${resources}`)}`;
    this.compactRevisionCache.current = { compact, resources, revision };
    return revision;
  }

  /**
   * Capture a detached, self-contained document state: the render payload.
   *
   * The update is a full serialization of the document, so this is O(document
   * size) and belongs on deliberate capture paths only. Observers that merely
   * need to know the document moved take {@link getRevision} through
   * {@link subscribeRevision} instead.
   */
  captureSnapshot(): WorkspaceDocumentSnapshot {
    const compact = this.compactDoc;
    if (compact) {
      // The EFFECTIVE state, settled: the pending batches folded into a copy
      // of the committed state, so the same state captures to the same bytes
      // whether or not the server has answered yet.
      compact.loadAllPages();
      const effective = decodeSnapshot(
        encodeSnapshot(compact.committed, { clocks: true }),
      );
      let seq = effective.headSeq;
      for (const batch of compact.effectiveBatches)
        replayBatch(effective, batch, (seq += 1));
      return {
        workspaceId: this.workspaceId,
        update: encodeCompactWorkspaceCapture({
          committed: encodeSnapshot(effective),
          pending: [],
          resources: Y.encodeStateAsUpdate(this.ydoc),
        }),
        revision: this.getRevision(),
      };
    }
    return {
      workspaceId: this.workspaceId,
      update: Y.encodeStateAsUpdate(this.ydoc),
      revision: this.getRevision(),
    };
  }

  /** Deliberate portable capture, including external/pending image bodies. Never on the edit path. */
  async captureEmbeddedSnapshot(): Promise<WorkspaceDocumentSnapshot> {
    const snapshot = this.captureSnapshot();
    const compact = isCompactWorkspaceCapture(snapshot.update)
      ? decodeCompactWorkspaceCapture(snapshot.update)
      : null;
    const copy = new Y.Doc();
    try {
      Y.applyUpdate(copy, compact?.resources ?? snapshot.update);
      const images = copy.getMap<Uint8Array>(IMAGES);
      // Classify references against the captured graph before any external body read yields.
      const references = workspaceImageReferences(this);
      const keys = new Set([...images.keys(), ...references.keys()]);
      for (const key of keys) {
        const held = images.get(key);
        const stored =
          held === undefined
            ? isStoredImageKey(key)
              ? key
              : null
            : decodeStoredImageRef(held);
        if (held && stored === null) continue;
        // Resolve the captured marker, never a mutable alias in the live Doc.
        const bytes =
          stored === null ? null : await this.imageStore?.load(stored);
        if (!bytes) {
          const use = references.get(key);
          if (!held && (use === 'dormant' || use === 'linked')) continue;
          throw new Error(`Image '${key}' is unavailable for portable capture`);
        }
        images.set(key, bytes.slice());
      }
      const resources = Y.encodeStateAsUpdate(copy);
      return {
        ...snapshot,
        update: compact
          ? encodeCompactWorkspaceCapture({ ...compact, resources })
          : resources,
      };
    } finally {
      copy.destroy();
    }
  }

  /**
   * Notify after every committed Yjs transaction, including changes made by
   * undo/redo, page/resource APIs, and future remote update application.
   * Yjs flattens nested transactions before emitting `afterTransaction`, so
   * an outer transaction yields exactly one notification.
   *
   * The listener is only told that the document moved: this fires on every
   * keystroke and layout frame, so a listener that needs the identity reads
   * {@link getRevision} when it acts, at most once per state.
   */
  subscribeRevision(listener: () => void): () => void {
    const subscription = () => listener();
    this.revisionListeners.add(subscription);
    if (!this.revisionObserverAttached) {
      this.ydoc.on('afterTransaction', this.afterRevisionTransaction);
      this.detachCompactRevision =
        this.compactDoc?.subscribeAfter(this.afterRevisionChange) ?? null;
      this.revisionObserverAttached = true;
    }
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      this.revisionListeners.delete(subscription);
      if (this.revisionListeners.size === 0 && this.revisionObserverAttached) {
        this.ydoc.off('afterTransaction', this.afterRevisionTransaction);
        this.detachCompactRevision?.();
        this.detachCompactRevision = null;
        this.revisionObserverAttached = false;
      }
    };
  }

  // --- Pages (thin delegators over the WorkspacePages manager) ---

  getPages(): readonly WorkspacePage[] {
    if (this.orderedPagesCache.current) return this.orderedPagesCache.current;
    this.orderedPagesCache.current = flattenPageStrip(
      this.getPageStripEntries(),
    ) as WorkspacePage[];
    return this.orderedPagesCache.current;
  }

  /**
   * The pages a user works on: every page but the document's internal ones,
   * unless nothing else is left, so a document always has a page to land on.
   */
  getUserPages(): readonly WorkspacePage[] {
    const pages = this.getPages();
    const cached = this.userPagesCache.current;
    if (cached?.source === pages) return cached.pages;
    const visible = pages.filter((page) => !isInternalPage(page));
    const userPages = visible.length > 0 ? visible : pages;
    this.userPagesCache.current = { source: pages, pages: userPages };
    return userPages;
  }

  /** The document's library page, the first in page order when a merge left several. */
  getLibraryPage(): WorkspacePage | undefined {
    return this.getPages().find((page) => page.role === 'library');
  }

  /** The library page's id, adding it (after every page, in no group) when there is none. */
  ensureLibraryPage(): string {
    return (
      this.getLibraryPage()?.id ??
      this.addPage(LIBRARY_PAGE_NAME, { role: 'library' })
    );
  }

  /** Registry order is only an input to strip composition, never visible order. */
  private registryPages(): readonly WorkspacePage[] {
    return this._pages.getPages();
  }

  getPage(id: string): WorkspacePage | undefined {
    return this._pages.getPage(id);
  }

  /** The page whose already-built graph is `graph`. */
  getPageBySceneGraph(graph: object | null): WorkspacePage | undefined {
    if (graph === null) return undefined;
    const known = this.pageByGraph.get(graph);
    if (
      known &&
      this.getPage(known.id) === known &&
      known.isSceneGraphLoaded &&
      known.sceneGraph === graph
    )
      return known;
    const page = this.getPages().find(
      (candidate) =>
        candidate.isSceneGraphLoaded && candidate.sceneGraph === graph,
    );
    if (page) this.pageByGraph.set(graph, page);
    return page;
  }

  /**
   * One lookup of the pages holding a node id, in page order (several only for
   * ids repeated across Yjs pages). Reads include earlier writes in an open batch.
   */
  createNodePageLookup(): (id: string) => readonly string[] {
    if (this.compactDoc) return createCompactNodePageLookup(this.compactDoc);
    return (id) => this.nodePageIndex.lookup(id);
  }

  /** Rejecting a page-local shortcut only needs possible membership, even on an unopened page. */
  mayContainNode(id: string): boolean {
    return this.compactDoc
      ? this.compactDoc.mayContainNode(id)
      : this.nodePageIndex.lookup(id).length > 0;
  }

  addPage(
    name: string,
    options: { readonly id?: string; readonly role?: PageRole } = {},
  ): string {
    return this._pages.addPage(
      name,
      indexAfter(lastRootIndex(this.registryPages(), this.getPageGroups())),
      options.id,
      options.role,
    );
  }

  /** Refuses a page operation on the library page while a user page sits beside it. */
  private assertNotLibraryPage(
    ids: readonly string[],
    operation: string,
  ): void {
    const user = this.getUserPages();
    for (const id of ids) {
      const page = this.getPage(id);
      if (page?.role === 'library' && !user.includes(page))
        throw new LibraryPageOperationError(operation);
    }
  }

  removePage(id: string): void {
    this.assertNotLibraryPage([id], 'remove');
    this._pageGroups.removePage(id, this.registryPages());
  }

  removePages(ids: readonly string[]): void {
    this.assertNotLibraryPage(ids, 'remove');
    this._pageGroups.removePages(ids, this.registryPages());
  }

  renamePage(id: string, name: string): void {
    this.assertNotLibraryPage([id], 'rename');
    this._pages.renamePage(id, name);
  }

  /** Set or clear the light colour and shared pattern, preserving the dark colour. */
  setPageCanvasBackground(
    id: string,
    background: PageCanvasBackground | null,
  ): void {
    this.assertNotLibraryPage([id], 'restyle');
    this._pages.setPageCanvasBackground(id, background);
  }

  /** Set or clear the dark-theme colour without changing the light colour or pattern. */
  setPageDarkCanvasColor(id: string, color: string | null): void {
    this.assertNotLibraryPage([id], 'restyle');
    this._pages.setPageDarkCanvasColor(id, color);
  }

  /**
   * Reassign fractional `SYS_INDEX` values for each page in the given order.
   * Pages not present in `newOrder` keep their existing index. Mirrors
   * `SceneGraph.reorderChildren`.
   */
  reorderPages(requestedOrder: readonly string[]): void {
    // The library page keeps its place; the order is of the pages beside it.
    const user = this.getUserPages();
    const newOrder = requestedOrder.filter((id) => {
      const page = this.getPage(id);
      return page?.role !== 'library' || user.includes(page);
    });
    const pages = this.registryPages();
    const groups = this.getPageGroups();
    const liveGroupIds = new Set(groups.map((group) => group.id));
    const first = newOrder
      .map((id) => this.getPage(id))
      .find((page) => page !== undefined);
    if (!first) return;
    const parentId =
      first.groupId !== null && liveGroupIds.has(first.groupId)
        ? first.groupId
        : null;
    this._pages.reorderPages(
      newOrder.filter((id) => {
        const page = pages.find((candidate) => candidate.id === id);
        if (!page) return false;
        const candidateParent =
          page.groupId !== null && liveGroupIds.has(page.groupId)
            ? page.groupId
            : null;
        return candidateParent === parentId;
      }),
    );
  }

  /**
   * Deep-clone a page with fresh node ids. Delegates to the pages manager,
   * which walks every entry in the source page's `yNodes` and rebuilds each
   * node Y.Map by copying primitives and recreating nested Y-types (Y.Map,
   * Y.Array, Y.Text): nested Y-types cannot be attached to two parents.
   *
   * Node ids are regenerated via `crypto.randomUUID()` and `SYS_PARENT_ID`
   * plus any cross-node references (`componentSet.defaultVariantId`,
   * `instance.componentSetId` / `variantId`) are remapped through the
   * `oldId → newId` map so the new page's hierarchy is self-contained.
   *
   * Returns the new page id.
   */
  duplicatePage(id: string, newName?: string): string {
    this.assertNotLibraryPage([id], 'duplicate');
    const { index, groupId } = this.duplicatePagePlacement(id);
    return this._pages.duplicatePage(id, newName, index, groupId);
  }

  /**
   * `duplicatePage` written in budgeted slices that give the thread back
   * between them. Run it inside one action (`atomic`): it stays one undo step
   * and one outbound update, and the copy equals what `duplicatePage` writes.
   */
  duplicatePageInSlices(
    id: string,
    slices: WriteSlices,
    newName?: string,
  ): Promise<string> {
    try {
      this.assertNotLibraryPage([id], 'duplicate');
    } catch (error) {
      return Promise.reject(error);
    }
    const { index, groupId } = this.duplicatePagePlacement(id);
    return this._pages.duplicatePageInSlices(
      id,
      slices,
      newName,
      index,
      groupId,
    );
  }

  /** Where a copy of page `id` goes: right after it, in its own group. */
  private duplicatePagePlacement(id: string): {
    index: string;
    groupId: string | null;
  } {
    const source = this.getPage(id);
    const groups = this.getPageGroups();
    const groupId =
      source?.groupId !== null &&
      source?.groupId !== undefined &&
      groups.some((group) => group.id === source.groupId)
        ? source.groupId
        : null;
    const siblings =
      groupId === null
        ? rootSiblings(this.registryPages(), groups)
        : groupMembers(this.registryPages(), groups, groupId);
    const at = siblings.findIndex((sibling) => sibling.id === id);
    const index = indexBetween(
      at === -1
        ? (siblings[siblings.length - 1]?.index ?? null)
        : siblings[at]!.index,
      at === -1 ? null : (siblings[at + 1]?.index ?? null),
    );
    return { index, groupId };
  }

  // --- Page groups ---

  getPageGroups(): readonly PageStripGroup[] {
    return this._pageGroups.getGroups();
  }

  getPageStripEntries(): readonly PageStripEntry[] {
    if (this.stripEntriesCache.current) return this.stripEntriesCache.current;
    // Before hydration the Yjs registry throws through its roots; the compact
    // one must not answer an empty strip either.
    if (this.compactDoc && !this.runtimeInitialized)
      throw new Error(
        'WorkspaceDoc pages are unavailable before schema initialization',
      );
    this.stripEntriesCache.current = buildPageStripEntries(
      this.registryPages(),
      this.getPageGroups(),
    );
    return this.stripEntriesCache.current;
  }

  /** The page strip a user sees: `getPageStripEntries` without the internal pages. */
  getUserPageStripEntries(): readonly PageStripEntry[] {
    const entries = this.getPageStripEntries();
    const cached = this.userStripCache.current;
    if (cached?.source === entries) return cached.entries;
    const userIds = new Set(this.getUserPages().map((page) => page.id));
    const userEntries = entries.flatMap((entry): PageStripEntry[] => {
      if (entry.kind === 'page')
        return userIds.has(entry.page.id) ? [entry] : [];
      const pages = entry.pages.filter((page) => userIds.has(page.id));
      return pages.length === entry.pages.length
        ? [entry]
        : [{ ...entry, pages }];
    });
    this.userStripCache.current = { source: entries, entries: userEntries };
    return userEntries;
  }

  addPageGroup(
    name: string,
    color: PageGroupColor,
    pageIds: readonly string[],
  ): string {
    this.assertNotLibraryPage(pageIds, 'group');
    return this._pageGroups.addGroup(name, color, pageIds, this.getPages());
  }

  renamePageGroup(id: string, name: string): void {
    this._pageGroups.renameGroup(id, name);
  }

  setPageGroupColor(id: string, color: PageGroupColor): void {
    this._pageGroups.setGroupColor(id, color);
  }

  movePagesToGroup(
    pageIds: readonly string[],
    groupId: string | null,
    anchor: PageStripAnchor,
  ): void {
    this.assertNotLibraryPage(pageIds, 'group');
    this._pageGroups.movePagesToGroup(
      pageIds,
      groupId,
      anchor,
      this.registryPages(),
    );
  }

  movePageGroup(groupId: string, anchor: PageStripAnchor): void {
    this._pageGroups.moveGroup(groupId, anchor, this.registryPages());
  }

  ungroupPageGroup(groupId: string): void {
    this._pageGroups.ungroup(groupId, this.registryPages());
  }

  subscribePageGroups(callback: () => void): () => void {
    return this._pageGroups.subscribeGroupList(callback);
  }

  /**
   * Subscribe to page-list changes (add/remove/rename). Fires after the
   * internal reconcile has processed the Y.Doc event, so
   * `getPages()` already reflects the new state.
   */
  subscribePages(cb: () => void): () => void {
    const stopPages = this._pages.subscribePageList(cb);
    const stopGroups = this._pageGroups.subscribeGroupList(cb);
    return () => {
      stopPages();
      stopGroups();
    };
  }

  // --- Editing session (this view's text-editing target) ---

  /**
   * Set this view's editing target with history: called inside
   * `doc.atomic(label, fn)`, the action's undo entry carries the change, so
   * undo / redo restore it ("Enter editing" / "Exit editing"). Nothing is
   * written into the document; the change rides the entry as a local effect
   * that undo reverts only while the target is still the one it set.
   */
  setLocalEditingNodeId(nodeId: string | null): void {
    const before = this.editingSession.get();
    this.editingSession.set(nodeId);
    this.undo.recordLocalEffect(
      this.editingSession.change(before, nodeId),
      this,
    );
  }

  /**
   * This view leaves `nodeId` and changes nothing else. Leaving is no undo
   * step: it ends the newest step if that was made in the text, so undoing the
   * step opens the text again and redoing it closes it. After an entry that
   * changed nothing it leaves no trace. Runs in order with the document's actions;
   * `applies` is asked then, whatever is being edited by that time, so it sees
   * what those actions made of the text and a newer session can keep it.
   */
  leaveLocalEditing(
    nodeId: string,
    applies: () => boolean = () => true,
  ): Promise<void> {
    return this.undo.endStepWith(nodeId, () => {
      if (!applies() || this.editingSession.get() !== nodeId) return null;
      this.editingSession.set(null);
      return this.editingSession.change(nodeId, null);
    });
  }

  /**
   * Untracked variant of `setLocalEditingNodeId`: no history entry. Use for
   * system-driven exits where the source action already has its own undo
   * entry (the selection-pruning path on node removal) or where undoing
   * wouldn't make sense (page switch).
   */
  setLocalEditingNodeIdSilently(nodeId: string | null): void {
    this.editingSession.set(nodeId);
  }

  /** Read this view's current editing target. */
  getLocalEditingNodeId(): string | null {
    return this.editingSession.get();
  }

  /**
   * Subscribe to changes of this view's editing target, including the ones
   * undo / redo make. Used by the product editing store to mirror it.
   */
  subscribeEditingSessions(cb: () => void): () => void {
    return this.editingSession.subscribe(cb);
  }

  // --- Image registry (content-hash → bytes) ---

  /** Stage every batch under the caller's single undo and rollback boundary. */
  async stageImportResources(
    resources: WorkspaceBinaryResourceBundle,
    slices?: WriteSlices,
  ): Promise<void> {
    this.persistence?.beginImportResources?.();
    const store = this.imageStore;
    const batchBytes = 8 * 1024 * 1024;
    const batchCount = 64;
    const { images, fonts } = resources;
    let start = 0;
    do {
      // A single large image travels alone and is still subject to the store's limit.
      let end = start;
      let bytes = 0;
      while (end < images.length && end - start < batchCount) {
        const size = images[end]!.bytes.byteLength;
        if (end > start && bytes + size > batchBytes) break;
        bytes += size;
        end++;
      }
      this.stageBinaryResourcesForAtomic({
        fonts: end === images.length ? fonts : [],
        images: images.slice(start, end),
      });
      if (end > start) await store?.flush?.();
      await slices?.yield();
      start = end;
    } while (start < images.length);
  }

  /**
   * @internal Stage binary cache entries for the atomic mechanism.
   *
   * Font/image maps are outside history, so the normal scene rollback cannot restore them.
   * This storage-owned operation snapshots every touched key before the first write and registers
   * compensation on the already-active atomic. Newly introduced ids are deleted and overwritten
   * entries are restored with defensive byte copies and complete font tuple metadata.
   *
   * Labeled-action ownership stays in `src/atomic/atomicWithBinaryResources.ts`; calling this
   * without an active atomic fails before any registry write.
   */
  stageBinaryResourcesForAtomic(
    resources: WorkspaceBinaryResourceBundle,
  ): void {
    this.assertBinaryResourceCapacity(resources);
    const stagedFonts = resources.fonts.map(prepareFontWrite);
    // Bytes held outside the document need no compensation: they are
    // content-addressed, so an image a rolled-back action introduced is an
    // orphan under its own digest, never a wrong answer for another key.
    const stagedImages = resources.images.flatMap(({ id, bytes }) => {
      const entry = this.imageRegistryEntry(id, bytes);
      return entry ? [{ id, bytes: entry }] : [];
    });

    const priorFonts = new Map<
      string,
      WorkspaceStoredFontResource | undefined
    >();
    const priorFontBodies = new Map<string, Uint8Array | undefined>();
    const priorImages = new Map<string, Uint8Array | null>();
    for (const { metadata, bodyKey } of stagedFonts) {
      if (!priorFonts.has(metadata.id))
        priorFonts.set(metadata.id, this.yFonts.get(metadata.id));
      if (!priorFontBodies.has(bodyKey))
        priorFontBodies.set(bodyKey, this.yFontBodies.get(bodyKey));
    }
    for (const image of stagedImages) {
      if (!priorImages.has(image.id)) {
        // The raw entry: a moved image's marker must come back as the marker.
        priorImages.set(image.id, this.yImages.get(image.id)?.slice() ?? null);
      }
    }

    const registered = this.registerAtomicRollback(() => {
      transact(this.ydoc, this, () => {
        for (const [id, resource] of priorFonts) {
          if (resource === undefined) this.yFonts.delete(id);
          else this.yFonts.set(id, resource);
        }
        this.restoreFontResourceBodies(priorFontBodies);
        for (const [id, bytes] of priorImages) {
          if (bytes === null) this.yImages.delete(id);
          else this.yImages.set(id, bytes.slice());
        }
      });
    });
    if (!registered) {
      throw new Error(
        'Binary resources can only be staged inside an active atomic action',
      );
    }

    transact(this.ydoc, this, () => {
      for (const font of stagedFonts) this.storeFontResource(font);
      for (const image of stagedImages) {
        this.yImages.set(image.id, image.bytes.slice());
      }
    });
  }

  /** @internal Install trusted run-owned bodies in an ephemeral validation workspace. */
  installPreparedCandidateResources(
    resources: PreparedCandidateResourceBundleV1,
  ): void {
    if (!isPreparedCandidateResourceBundle(resources)) {
      throw new Error('Prepared candidate resources are not trusted');
    }
    this.preparedCandidateResources = resources;
  }

  /** @internal Compare trusted resources by tuple and run-owned backing identity, never bytes. */
  findPreparedCandidateResourceMismatch(
    resources: PreparedCandidateResourceBundleV1,
  ): { readonly kind: 'font' | 'image'; readonly id: string } | null {
    if (!isPreparedCandidateResourceBundle(resources)) {
      throw new Error('Prepared candidate resources are not trusted');
    }
    if (this.preparedCandidateResources === resources) return null;
    const manifest = resources.manifest;
    for (const font of manifest.fonts) {
      const actual = this.yFonts.get(font.id);
      const body = this.yFontBodies.get(font.blobDigest);
      const matches = withPreparedCandidateResourceBody(
        resources,
        font.blobDigest,
        (expectedBody) =>
          actual !== undefined &&
          actual.family === font.family &&
          actual.weight === font.weight &&
          actual.italic === (font.style === 'italic') &&
          actual.bodyKey === font.blobDigest &&
          body !== undefined &&
          body.buffer === expectedBody &&
          body.byteOffset === 0 &&
          body.byteLength === expectedBody.byteLength,
      );
      if (!matches) return { kind: 'font', id: font.id };
    }
    for (const image of manifest.images) {
      const actual = this.yImages.get(image.id);
      const matches = withPreparedCandidateResourceBody(
        resources,
        image.blobDigest,
        (body) =>
          actual !== undefined &&
          actual.buffer === body &&
          actual.byteOffset === 0 &&
          actual.byteLength === body.byteLength,
      );
      if (!matches) return { kind: 'image', id: image.id };
    }
    return null;
  }

  /** @internal Stage trusted bodies without copying them once per logical manifest entry. */
  stagePreparedCandidateResourcesForAtomic(
    resources: PreparedCandidateResourceBundleV1,
  ): void {
    if (!isPreparedCandidateResourceBundle(resources)) {
      throw new Error('Prepared candidate resources are not trusted');
    }
    const manifest = resources.manifest;
    this.assertPersistenceCapacity(
      manifest.blobs.reduce((total, blob) => total + blob.byteLength, 0),
    );
    const priorFonts = new Map<string, WorkspaceStoredFontResource | null>();
    const priorFontBodies = new Map<
      (typeof manifest.fonts)[number]['blobDigest'],
      Uint8Array | undefined
    >();
    const priorImages = new Map<string, Uint8Array | null>();
    for (const font of manifest.fonts) {
      if (!priorFonts.has(font.id)) {
        priorFonts.set(font.id, this.yFonts.get(font.id) ?? null);
      }
      if (!priorFontBodies.has(font.blobDigest)) {
        priorFontBodies.set(
          font.blobDigest,
          this.yFontBodies.get(font.blobDigest),
        );
      }
    }
    for (const image of manifest.images) {
      if (!priorImages.has(image.id)) {
        priorImages.set(image.id, this.yImages.get(image.id) ?? null);
      }
    }

    const registered = this.registerAtomicRollback(() => {
      transact(this.ydoc, this, () => {
        for (const [id, resource] of priorFonts) {
          if (resource === null) this.yFonts.delete(id);
          else this.yFonts.set(id, resource);
        }
        this.restoreFontResourceBodies(priorFontBodies);
        for (const [id, bytes] of priorImages) {
          if (bytes === null) this.yImages.delete(id);
          else this.yImages.set(id, bytes);
        }
      });
    });
    if (!registered) {
      throw new Error(
        'Prepared candidate resources can only be staged inside an active atomic action',
      );
    }

    transact(this.ydoc, this, () => {
      for (const bodyKey of priorFontBodies.keys()) {
        withPreparedCandidateResourceBody(resources, bodyKey, (body) =>
          this.yFontBodies.set(bodyKey, new Uint8Array(body)),
        );
      }
      for (const font of manifest.fonts) {
        withPreparedCandidateResourceBody(resources, font.blobDigest, () => {
          this.yFonts.set(font.id, {
            id: font.id,
            family: font.family,
            weight: font.weight,
            italic: font.style === 'italic',
            bodyKey: font.blobDigest,
          });
        });
      }
      for (const image of manifest.images) {
        withPreparedCandidateResourceBody(resources, image.blobDigest, (body) =>
          this.yImages.set(image.id, new Uint8Array(body)),
        );
      }
    });
  }

  /** Remember only omissions witnessed in the source archive. These resource facts outlive undo. */
  recordImportedImagePlaceholders(
    keys: Iterable<string>,
    use: ImageBodyUse,
  ): void {
    const compact = this.compactDoc;
    const fields = [...keys]
      .filter(
        (key) =>
          !this.hasImage(key) && !this.isImportedImagePlaceholder(key, use),
      )
      .map((key) => importedImagePlaceholderField(key, use));
    if (!fields.length) return;
    if (compact) {
      compact.transact(IMPORTED_IMAGE_ORIGIN, () => {
        for (const field of fields)
          compact.set('meta', COMPACT_META_ENTITY, field, true);
      });
    } else {
      transact(this.ydoc, IMPORTED_IMAGE_ORIGIN, () => {
        for (const field of fields) this.yMeta.set(field, true);
      });
    }
  }

  isImportedImagePlaceholder(key: string, use: ImageBodyUse): boolean {
    if (this.yImages.has(key)) return false;
    const field = importedImagePlaceholderField(key, use);
    return (
      (this.compactDoc
        ? this.compactDoc.get('meta', COMPACT_META_ENTITY, field)
        : this.yMeta.get(field)) === true
    );
  }

  /**
   * Register image bytes under their content hash. The caller computes `hash`
   * through `computeImageHash`, so the same bytes always map to the same key
   * regardless of which producer registered them. Idempotent: re-adding the same
   * hash overwrites with identical bytes.
   *
   * The registry root is deliberately OUTSIDE history: bytes are
   * content-addressed, so undoing the fill that referenced them leaves a
   * harmless dedup-forever orphan rather than dropping bytes another node may
   * still reference. Pinned by `__tests__/import/finalizeSourceImport.test.ts`.
   */
  addImage(hash: string, bytes: Uint8Array): void {
    const entry = this.imageRegistryEntry(hash, bytes);
    if (entry) transact(this.ydoc, this, () => this.yImages.set(hash, entry));
  }

  /**
   * {@link addImage} for a producer that can wait. Images can arrive faster
   * than their store writes them, and a store holds only so many unwritten.
   */
  async addImageWhenRoom(hash: string, bytes: Uint8Array): Promise<void> {
    for (
      let wait = this.imageStore?.room?.(bytes.byteLength);
      wait;
      wait = this.imageStore?.room?.(bytes.byteLength)
    )
      await wait;
    this.addImage(hash, bytes);
  }

  /** Restoring a known placeholder leaves a durable body reference so subsequent loss is detected. */
  private imageRegistryEntry(
    key: string,
    bytes: Uint8Array,
  ): Uint8Array | null {
    if (this.imageStore === null || !isStoredImageKey(key))
      return bytes.slice();
    this.imageStore.put(key, bytes.slice());
    return this.isImportedImagePlaceholder(key, 'required')
      ? encodeStoredImageRef(key)
      : null;
  }

  /**
   * Read a defensive copy of image bytes by content hash, or `null` if
   * unregistered. Yjs hands back the stored reference, so both the write and
   * the read copy; otherwise a caller could mutate the document's bytes in
   * place, behind the CRDT's back.
   */
  getImage(hash: string): Uint8Array | null {
    const held = this.yImages.get(hash);
    if (held === undefined) return this.imageStore?.peek(hash)?.slice() ?? null;
    // An entry whose bytes moved to the image store holds a marker naming them.
    const moved = decodeStoredImageRef(held);
    if (moved === null) return held.slice();
    return this.imageStore?.peek(moved)?.slice() ?? null;
  }

  /**
   * Whether the document already references bytes under `hash`, held or moved
   * to the image store. Producers dedup on this rather than on `getImage`,
   * which answers only bytes in memory.
   */
  hasImage(hash: string): boolean {
    return this.yImages.has(hash) || this.imageStore?.peek(hash) != null;
  }

  /** The store key an entry's bytes live under, when they are not in the document. */
  private storedKeyFor(hash: string): string | null {
    const held = this.yImages.get(hash);
    if (held !== undefined) return decodeStoredImageRef(held);
    return isStoredImageKey(hash) ? hash : null;
  }

  /**
   * Image bytes wherever they are: the document, or the image store, which may
   * have to fetch them. `null` when neither has them.
   */
  async loadImage(hash: string): Promise<Uint8Array | null> {
    const held = this.getImage(hash);
    const stored = this.storedKeyFor(hash);
    if (held !== null || this.imageStore === null || stored === null)
      return held;
    return (await this.imageStore.load(stored))?.slice() ?? null;
  }

  // --- Font registry (resource id → bytes) ---

  /**
   * Register an exact, tuple-addressable font resource. Same tracked origin,
   * defensive-copy and out-of-undo-scope rules as `addImage`: a resource
   * registry is a keyed byte cache, not user-undoable state.
   */
  addFont(resource: WorkspaceFontResource): void {
    transact(this.ydoc, this, () => {
      this.storeFontResource(prepareFontWrite(resource));
    });
  }

  /** Read an exact font resource with defensive bytes, or `null` when absent. */
  getFont(id: string): WorkspaceFontResource | null {
    const resource = this.yFonts.get(id);
    if (resource === undefined) return null;
    const bytes = this.yFontBodies.get(resource.bodyKey);
    return bytes === undefined
      ? null
      : {
          ...fontMetadata(resource),
          bytes: bytes.slice(),
        };
  }

  /** Header-only access for a resource owner; no font bodies are copied on typing or dragging. */
  getFontMetadata(): readonly Readonly<WorkspaceStoredFontResource>[] {
    return [...this.yFonts.values()];
  }
  hasFontResource(id: string): boolean {
    return this.yFonts.has(id);
  }
  /** Every font resource with defensive byte copies, in document insertion order. */
  getFonts(): readonly WorkspaceFontResource[] {
    return [...this.yFonts.keys()].flatMap((id) => {
      const resource = this.getFont(id);
      return resource === null ? [] : [resource];
    });
  }

  private storeFontResource({
    metadata,
    bodyKey,
    body,
  }: ReturnType<typeof prepareFontWrite>): void {
    // ID-addressed registrations may replace their body. A prepared body is
    // shared by any tuple naming its digest, so its bytes must stay immutable.
    if (body instanceof Uint8Array) this.yFontBodies.set(bodyKey, body);
    else {
      const existing = this.yFontBodies.get(bodyKey);
      if (existing === undefined)
        this.yFontBodies.set(bodyKey, body.copyBytes());
      else if (!body.matches(existing))
        throw new Error(`Conflicting font body for ${bodyKey}`);
    }
    this.yFonts.set(metadata.id, { ...metadata, bodyKey });
  }

  private restoreFontResourceBodies(
    prior: ReadonlyMap<string, Uint8Array | undefined>,
  ): void {
    if (prior.size === 0) return;
    // A held action can attach another tuple to a staged body across a yield.
    const referenced = new Set(
      [...this.yFonts.values()].map(({ bodyKey }) => bodyKey),
    );
    for (const [bodyKey, body] of prior) {
      if (this.yFontBodies.get(bodyKey) === body) continue;
      if (body === undefined) {
        if (!referenced.has(bodyKey)) this.yFontBodies.delete(bodyKey);
      } else this.yFontBodies.set(bodyKey, body);
    }
  }

  /** `true` while an empty document waits for authority before seeding. */
  isAwaitingAuthority(): boolean {
    return this.awaitingAuthority;
  }

  /** Resolves once the schema and runtime are initialized. */
  whenHydrated(): Promise<void> {
    return this.hydration.promise;
  }

  /**
   * Finish a hydration deferred by `onFreshDocument`: `'seed'` runs the fresh
   * seed, `'authoritative'` initializes from state already applied to `ydoc`.
   * Serialized and idempotent; a failed completion may be retried.
   */
  completeFreshHydration(source: 'seed' | 'authoritative'): Promise<void> {
    if (!this.awaitingAuthority) return Promise.resolve();
    this.freshCompletion ??= (async () => {
      try {
        const kind = this.hydrationKind();
        if (source === 'authoritative' && kind === 'fresh')
          throw new WorkspaceAuthoritativeStateEmptyError(this.workspaceId);
        // The server may still hold the document at an older schema: run the
        // same registered upgrade any opened copy gets, before today's schema
        // checks, as a local write the outbox never publishes.
        if (source === 'authoritative') this.upgradeHydratedYjsSchema();
        await this.initializeHydrated(source === 'seed' ? 'fresh' : kind);
        this.awaitingAuthority = false;
      } finally {
        this.freshCompletion = null;
      }
    })();
    return this.freshCompletion;
  }

  // --- Teardown ---

  destroy(): Promise<void> {
    if (this.destroyed) return Promise.resolve();
    return this.persistenceDurability === 'disk'
      ? this.flushAndRelease()
      : this.release();
  }

  private async flushAndRelease(): Promise<void> {
    await this.flushPersistence();
    await awaitAttachedActions(this);
    await this.flushPersistence();
    return this.release();
  }

  private release(): Promise<void> {
    // Only pooled documents go back through the pool's ref-counted, deferred
    // release. An ephemeral document has no pool entry: releasing its id
    // would decrement a ref count that belongs to somebody else's instance.
    return this.pooled
      ? docPool.release(this.persistencePoolKey, () => this.teardown())
      : this.teardown();
  }

  private async teardown(primaryError?: unknown): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    this.authoredGeometryOrigins.clear();
    if (this.revisionObserverAttached) {
      this.ydoc.off('afterTransaction', this.afterRevisionTransaction);
      this.detachCompactRevision?.();
      this.detachCompactRevision = null;
      this.revisionObserverAttached = false;
    }
    this.revisionListeners.clear();
    this.hydration.reject(new Error('WorkspaceDoc was destroyed'));
    const cleanupErrors: unknown[] = [];
    const attempt = async (
      cleanup: () => void | Promise<void>,
    ): Promise<void> => {
      try {
        await cleanup();
      } catch (error) {
        cleanupErrors.push(error);
      }
    };
    // Pages manager owns the pageObserver + per-page meta observers + the
    // pages map; it unobserves them (pageObserver first, then per-page) and
    // destroys each page, collecting failures through the same `attempt`.
    for (const cleanup of this.stripCacheCleanup) await attempt(cleanup);
    this.stripCacheCleanup = [];
    this.yjsRevision.dispose();
    this.cacheScope.dispose();
    await this._pageGroups.teardown(attempt);
    await this._pages.teardown(attempt);
    this.nodePageIndex.dispose();
    this.editingSession.dispose();
    if (this.undoDiagnosticsCleanup) {
      await attempt(this.undoDiagnosticsCleanup);
      this.undoDiagnosticsCleanup = null;
    }
    if (this.historyRecorderCleanup) {
      await attempt(this.historyRecorderCleanup);
      this.historyRecorderCleanup = null;
    }
    await attempt(() => this._undo?.destroy());
    this._undo = null;
    if (this.tokenMirror) {
      const mirror = this.tokenMirror;
      this.tokenMirror = null;
      await attempt(() => mirror.destroy());
    } else await attempt(() => this._tokenStore?.destroy());
    this._tokenStore = null;
    this._tokenThemeStore = null;
    await attempt(() => this._programs?.destroy());
    this._programs = null;
    this._pluginData = null;
    this._comments?.dispose();
    this._comments = null;
    this.preparedCandidateResources = null;
    for (const cleanup of this.compactCleanups.reverse())
      await attempt(cleanup);
    this.compactCleanups = [];
    await attempt(() => this.compactPersistence?.destroy());
    this.compactPersistence = null;
    await attempt(() => this.compactLink?.close());
    this.compactLink = null;
    await attempt(() => this.compactDoc?.destroy());
    await attempt(() => this.persistence?.destroy());
    this.persistence = undefined;
    await attempt(() => textBodyStoreFor(this.ydoc).dispose());
    await attempt(() => this.ydoc.destroy());
    if (cleanupErrors.length === 0) return;
    if (primaryError !== undefined) {
      if (
        typeof primaryError === 'object' ||
        typeof primaryError === 'function'
      ) {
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
   * Seeds meta + a default page if (and only if) the underlying Y.Doc is
   * empty. Token Sets stay empty until the first Token is authored. Idempotent: no-op when pages
   * or meta already exist. Implemented by `seedFreshWorkspace` in
   * `./seedWorkspace`; this wrapper keeps the destroyed-guard + threads the
   * bound roots.
   *
   * Private: triggered from `open()` (cold start) or `attachPersistence()`
   * (hot start). External callers should use `WorkspaceDoc.open(...)`.
   */
  private bootstrapFreshWorkspace(): void {
    if (this.destroyed) return;
    seedFreshWorkspace({
      ydoc: this.ydoc,
      roots: this.requireRoots(),
      workspaceId: this.workspaceId,
      workspaceName: this.workspaceName,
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
    // Historical shapes must be converted before today's root validators run.
    // Durable providers have already published before resolving whenSynced.
    if (!this.persistence) this.upgradeHydratedYjsSchema();
    const hydrationKind = this.hydrationKind();
    if (
      hydrationKind === 'fresh' &&
      (await this.onFreshDocument?.()) === 'await-authority'
    ) {
      if (!this.destroyed) this.awaitingAuthority = true;
      return;
    }
    await this.initializeHydrated(hydrationKind);
  }

  /**
   * Upgrade a Yjs document holding state at an older schema in memory, under
   * {@link WORKSPACE_SCHEMA_UPGRADE_ORIGIN}: untracked by history and skipped by
   * the realtime outbox. Durable providers upgrade their stored copy themselves
   * before resolving; the compact store upgrades its snapshot when it opens.
   */
  private upgradeHydratedYjsSchema(): void {
    if (this.compactDoc) return;
    const upgrade = prepareYjsWorkspaceUpgrade(this.ydoc);
    if (!upgrade) return;
    Y.applyUpdate(this.ydoc, upgrade.update, WORKSPACE_SCHEMA_UPGRADE_ORIGIN);
    this.snapshotSchemaUpgraded = true;
  }

  /** `'fresh'` when the store holds nothing yet, else `'persisted'`. */
  private hydrationKind(): 'fresh' | 'persisted' {
    const compact = this.compactDoc;
    if (compact) {
      // The resource Y.Doc must hold only known roots either way.
      inspectHydratedRootTypes(this.ydoc);
      return compact.exists('meta', COMPACT_META_ENTITY)
        ? 'persisted'
        : 'fresh';
    }
    return inspectHydratedRootTypes(this.ydoc);
  }

  private async initializeHydrated(
    hydrationKind: 'fresh' | 'persisted',
  ): Promise<void> {
    if (this.destroyed) return;
    if (this.compactDoc) {
      await this.initializeCompactHydrated(hydrationKind);
      return;
    }
    if (hydrationKind === 'persisted') {
      assertHydratedWorkspaceSchema(this.ydoc);
    }
    this.bindCanonicalRoots();
    if (hydrationKind === 'fresh') this.bootstrapFreshWorkspace();
    assertCurrentWorkspaceSchemaVersion(this.yMeta.get(META_STORE_VERSION));
    assertPluginDataRoot(this.yPluginData);
    if (this.destroyed) return;
    this.initializeRuntime();
    this.hydration.resolve();
  }

  private initializeRuntime(): void {
    if (this.runtimeInitialized || this.destroyed) return;

    // Plugin data is document content: its writes take the engine's guarded
    // transact under this document's tracked origin, like scene writes.
    this._pluginData = new PluginDataStore(this.yPluginData, (fn) =>
      transact(this.ydoc, this, fn),
    );
    // Comments write under their own untracked origin: never on the undo stack.
    this._comments = new CommentStore(this.yComments, (fn) =>
      transact(this.ydoc, COMMENTS_ORIGIN, fn),
    );

    // Bootstrap every existing page + attach the registry-level page observer.
    this._pages.bootstrapInitial();
    this._pageGroups.bootstrapInitial();
    this.stripCacheCleanup = [
      this._pages.subscribePageList(() => {
        this.stripEntriesCache.current = null;
        this.orderedPagesCache.current = null;
      }),
      this._pageGroups.subscribeGroupList(() => {
        this.stripEntriesCache.current = null;
        this.orderedPagesCache.current = null;
      }),
    ];

    // The document as history sees it: every root an undo can change, by
    // name. Nested maps (a page's `nodes`) are entities below their root.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Yjs type variance.
    const historyRoots = new Map<string, Y.AbstractType<any>>([
      [PAGES, this.yPages],
      [PAGE_GROUPS, this.yPageGroups],
      [SETS, this.ySets],
      [TOKENS, this.yTokens],
      [MODES, this.yTokenThemes],
      [COLLECTIONS, this.yTokenThemeGroups],
      [ACTIVE_MODES, this.yActiveTokenThemes],
      [SET_STATUSES, this.ySetStatuses],
      [PROGRAMS, this.yPrograms],
      [META, this.yMeta],
      [PLUGIN_DATA, this.yPluginData],
    ]);
    const target = new YjsHistoryTarget(this.ydoc, historyRoots);
    const binding = {
      manager: new HistoryManager({
        mergeText: mergeYjsTextChanges,
        target,
        place: () => this.editingSession.get(),
      }),
      target,
    };
    const undo = this.undoFactory
      ? this.undoFactory(this, binding, this.ydoc, historyRoots)
      : new Undo(this, binding);
    this._undo = undo;
    undo.addOutsideOrigin(AGENT_WRITE_ORIGIN);
    // The kind is decided once per transaction and handed to the batch.
    const kinds = new WeakMap<Y.Transaction, HistoryTransactionKind>();
    const kindOf = (transaction: Y.Transaction) => {
      let kind = kinds.get(transaction);
      if (kind === undefined) {
        kind = undo.classifyHistoryTransaction(transaction);
        kinds.set(transaction, kind);
      }
      return kind;
    };
    this.historyRecorderCleanup = attachYjsHistoryRecorder(this.ydoc, {
      roots: historyRoots,
      accepts: (transaction) => kindOf(transaction) !== null,
      onBatch: (batch, transaction) =>
        undo.recordHistoryBatch(batch, kindOf(transaction)),
      keepProperty: (transaction) =>
        kindOf(transaction) === 'foreign'
          ? undo.history.foreignWriteFilter()
          : null,
      // What undo may bring back stays collectable only once history lets go.
      retainDeletions: (transaction) => {
        const kind = kindOf(transaction);
        return kind === 'tracked' || kind === 'history' || kind === 'held';
      },
      onError: (error) => undo.noteHistoryCaptureFailure(error),
    });

    attachAtomic(this);
    this._tokenStore = new TokenStore(
      this.ydoc,
      this.ySets,
      this.yTokenThemes,
      this.yTokenThemeGroups,
      this.yActiveTokenThemes,
      this.ySetStatuses,
      this,
      { tokensRoot: this.yTokens },
    );
    this._tokenThemeStore = new TokenThemeStore(this._tokenStore);
    this._programs = new YjsProgramRegistry(this.ydoc, this.yPrograms, this);
    this.undoDiagnosticsCleanup = this._undo.on('stack-item-popped', () => {
      refreshPropertySourceDiagnostics(this);
    });
    this.runtimeInitialized = true;
  }

  // --- Compact backend -------------------------------------------------

  /**
   * Open the compact store's durable copy: the committed snapshot, its log
   * and the unanswered batches (`CompactPersistence`), plus the resource
   * Y.Doc through the ordinary y-indexeddb provider.
   */
  private async openCompactStorage(dbName: string): Promise<void> {
    if (this.destroyed) return;
    const options = this.compactOptions;
    const { persistence, stored } = await CompactPersistence.open(
      compactWorkspaceDbName(dbName),
    );
    this.compactPersistence = persistence;
    this.compactStoredCursor = stored.cursor;
    if (this.destroyed) return;
    await this.attachPersistence(compactResourcesDbName(dbName));
    if (this.destroyed) return;
    const replacing = options.replaceStored === true && !!options.snapshot;
    const fromSnapshot =
      !!options.snapshot &&
      (replacing || (stored.snapshot === null && stored.log.length === 0));
    // Incoming resources remain isolated until the document passes admission.
    // The compact publisher never claims an atomic migration across databases.
    const incomingResources = fromSnapshot ? options.resources : undefined;
    const resourceSource = incomingResources?.byteLength
      ? new Y.Doc()
      : this.ydoc;
    try {
      if (resourceSource !== this.ydoc) {
        Y.applyUpdate(resourceSource, Y.encodeStateAsUpdate(this.ydoc));
        Y.applyUpdate(resourceSource, incomingResources!.slice());
      }
      inspectHydratedRootTypes(resourceSource);
      if (resourceSource.share.has(PLUGIN_DATA))
        assertPluginDataRoot(resourceSource.getMap(PLUGIN_DATA));
      const compact = await this.attachCompactDocument(
        fromSnapshot
          ? {
              snapshot: options.snapshot!,
              pending: options.pending ?? (replacing ? [] : stored.pending),
            }
          : stored,
        undefined,
        async (prepared, candidate) => {
          const published = fromSnapshot
            ? await persistence.publishReplacement(
                stored,
                {
                  snapshot: prepared?.snapshot ?? options.snapshot!,
                  revision: prepared?.revision ?? candidate.committedRevision,
                  headSeq: prepared?.headSeq ?? candidate.committed.headSeq,
                  pending: prepared?.pending ?? candidate.pendingBatches,
                },
                prepared ?? undefined,
              )
            : prepared
              ? await persistence.publishUpgrade(stored, prepared)
              : null;
          if (published) this.compactStoredCursor = published.cursor;
          if (incomingResources?.byteLength)
            Y.applyUpdate(
              this.ydoc,
              incomingResources.slice(),
              COMPACT_BOOTSTRAP_ORIGIN,
            );
        },
        () => Y.encodeStateAsUpdate(resourceSource),
      );
      persistence.attach(compact);
    } finally {
      if (resourceSource !== this.ydoc) resourceSource.destroy();
    }
  }

  /**
   * Compact backend with persistence: the resume cursor the durable copy held
   * when the document was opened (`null` for none, or a Yjs document).
   */
  get compactStoredCursorAtOpen(): CompactStoredCursor | null {
    return this.compactStoredCursor;
  }

  /**
   * Compact backend with persistence: record the server head the document now
   * holds, beside it, so the next open resumes by cursor. A no-op otherwise.
   */
  persistCompactCursor(cursor: CompactStoredCursor | null): void {
    this.compactPersistence?.writeCursor(cursor);
  }

  /** Read the resume cursor of a stored compact copy without opening it. */
  static readStoredCompactCursor(
    workspaceId: string,
    cacheKey?: string,
  ): Promise<CompactStoredCursor | null> {
    return CompactPersistence.readCursor(
      compactWorkspaceDbName(workspaceDbName(workspaceId, cacheKey)),
    );
  }

  /**
   * Build the compact document (from `source`, or empty), restore what a
   * durable copy kept, connect it to its server and install the compact
   * page and page-group managers. Before any page graph exists.
   */
  private async attachCompactDocument(
    source: CompactSource | Uint8Array | null,
    revision?: string | null,
    publishUpgrade?: (
      prepared: PreparedCompactWorkspaceUpgrade | null,
      candidate: CompactDocument,
    ) => Promise<void>,
    captureResources: () => Uint8Array = () => Y.encodeStateAsUpdate(this.ydoc),
  ): Promise<CompactDocument> {
    const input: CompactSource =
      source instanceof Uint8Array || source === null
        ? { snapshot: source, revision }
        : source;
    let link: CompactTransportLink | null = null;
    const options = {
      outbox: {
        send: (batch: Parameters<CompactTransportLink['send']>[0]) =>
          link?.send(batch),
      },
      clientID: this.ydoc.clientID,
      revisionSeed: input.revision ?? undefined,
    };
    const snapshot = input.snapshot ?? this.compactOptions.snapshot ?? null;
    let compact = snapshot
      ? CompactDocument.fromSnapshot(snapshot, options)
      : new CompactDocument(new CompactDocumentState(), options);
    // Teardown owns the allocated model even if replay or schema admission fails.
    this.compactDoc = compact;
    compact.replayCommitted(input.log ?? []);
    const prepared = prepareCompactWorkspaceUpgrade(
      { ...input, snapshot },
      this.workspaceId,
      captureResources,
      compact,
    );
    await publishUpgrade?.(prepared, compact);
    if (prepared) {
      this.snapshotSchemaUpgraded = true;
      compact.destroy();
      compact = CompactDocument.fromSnapshot(prepared.snapshot, {
        ...options,
        revisionSeed: prepared.revision,
      });
      this.compactDoc = compact;
      compact.restorePending(prepared.pending);
    }
    assertCompactSchema(compact);
    const transport =
      this.compactOptions.transport ??
      new CompactLoopbackServer({ headSeq: compact.committed.headSeq });
    link = transport.link();
    this.compactLink = link;
    link.attach(compact);
    // Local writes consult the host's edit authority, installed on the
    // resource Y.Doc (whose rollback exemption covers atomic compensation).
    compact.setLocalWriteGuard(() => assertLocalMutationAllowed(this.ydoc));
    compact.resendPending();
    this._pages = new CompactWorkspacePages(this, compact, {
      eager: this.compactOptions.eagerPages ?? true,
      firstPageId: this.compactOptions.firstPageId ?? null,
    });
    this._pageGroups = new WorkspacePageGroups(
      compactPageGroupStorage(compact, this),
    );
    return compact;
  }

  private async initializeCompactHydrated(
    hydrationKind: 'fresh' | 'persisted',
  ): Promise<void> {
    const compact = this.compactDoc!;
    this.bindCanonicalRoots();
    if (hydrationKind === 'fresh') this.seedCompactWorkspace(compact);
    if (this.yPluginData.size === 0)
      transact(this.ydoc, COMPACT_BOOTSTRAP_ORIGIN, () =>
        initializeFreshPluginDataRoot(this.yPluginData),
      );
    assertCurrentWorkspaceSchemaVersion(
      compact.get('meta', COMPACT_META_ENTITY, META_STORE_VERSION),
    );
    assertPluginDataRoot(this.yPluginData);
    if (this.destroyed) return;
    this.initializeCompactRuntime(compact);
    this.hydration.resolve();
  }

  /** Meta + a default page, the compact twin of `seedFreshWorkspace`. */
  private seedCompactWorkspace(compact: CompactDocument): void {
    if (compact.exists('meta', COMPACT_META_ENTITY)) return;
    const pageId = `page-${crypto.randomUUID()}`;
    const now = Date.now();
    compact.transact(COMPACT_BOOTSTRAP_ORIGIN, () => {
      compact.create('meta', COMPACT_META_ENTITY, {
        [META_WORKSPACE_ID]: this.workspaceId,
        [META_WORKSPACE_NAME]: this.workspaceName,
        [META_CREATED_AT]: now,
        [META_UPDATED_AT]: now,
        [META_STORE_VERSION]: CURRENT_WORKSPACE_SCHEMA_VERSION,
        [META_BASE_FONT_SIZE]: 16,
      });
      compact.create('page', pageId, {
        [SYS_NAME]: 'Page 1',
        [SYS_VERSION]: 1,
        [PAGE_EMPTY_CANVAS_INTRO_PENDING]: true,
        'sys:placement': {
          parentId: null,
          index: indexAfter(null),
        } as JsonValue,
      });
    });
  }

  private initializeCompactRuntime(compact: CompactDocument): void {
    if (this.runtimeInitialized || this.destroyed) return;
    // Plugin data stays in the resource Y.Doc; a write nested in a compact
    // transaction takes that transaction's origin.
    this._pluginData = new PluginDataStore(this.yPluginData, (fn) =>
      transact(this.ydoc, this.resourceWriteOrigin(), fn),
    );
    // Comments live in the resource Y.Doc here; the product does not offer
    // them on this backend yet.
    this._comments = new CommentStore(this.yComments, (fn) =>
      transact(this.ydoc, COMMENTS_ORIGIN, fn),
    );
    this._pages.bootstrapInitial();
    this._pageGroups.bootstrapInitial();
    this.stripCacheCleanup = [
      this._pages.subscribePageList(() => {
        this.stripEntriesCache.current = null;
        this.orderedPagesCache.current = null;
      }),
      this._pageGroups.subscribeGroupList(() => {
        this.stripEntriesCache.current = null;
        this.orderedPagesCache.current = null;
      }),
    ];

    // One history over both stores: compact entities (`[kind, id, …]`) and
    // the resource Y.Doc's plugin data (`['pluginData', …]`).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Yjs type variance.
    const resourceRoots = new Map<string, Y.AbstractType<any>>([
      [PLUGIN_DATA, this.yPluginData],
    ]);
    const target = new RoutedHistoryTarget([
      {
        owns: (segment) => segment !== PLUGIN_DATA,
        target: new CompactHistoryTarget(compact),
      },
      {
        owns: (segment) => segment === PLUGIN_DATA,
        target: new YjsHistoryTarget(this.ydoc, resourceRoots),
      },
    ]);
    const binding = {
      manager: new HistoryManager({
        mergeText: mergeYjsTextChanges,
        target,
        place: () => this.editingSession.get(),
      }),
      target,
    };
    const undo = this.undoFactory
      ? this.undoFactory(this, binding, this.ydoc, resourceRoots)
      : new Undo(this, binding);
    this._undo = undo;
    undo.addOutsideOrigin(AGENT_WRITE_ORIGIN);
    const kinds = new WeakMap<object, HistoryTransactionKind>();
    const kindOf = (transaction: {
      readonly origin: unknown;
      readonly local: boolean;
    }) => {
      let kind = kinds.get(transaction);
      if (kind === undefined) {
        kind = undo.classifyHistoryTransaction(transaction);
        kinds.set(transaction, kind);
      }
      return kind;
    };
    const detachCompact = attachCompactHistoryRecorder(compact, {
      accepts: (change) =>
        change.replacements !== undefined || kindOf(change.provenance) !== null,
      onBatch: (batch, change) =>
        undo.recordHistoryBatch(batch, kindOf(change.provenance)),
    });
    const detachResources = attachYjsHistoryRecorder(this.ydoc, {
      roots: resourceRoots,
      accepts: (transaction) => kindOf(transaction) !== null,
      onBatch: (batch, transaction) =>
        undo.recordHistoryBatch(batch, kindOf(transaction)),
      keepProperty: (transaction) =>
        kindOf(transaction) === 'foreign'
          ? undo.history.foreignWriteFilter()
          : null,
      retainDeletions: (transaction) => {
        const kind = kindOf(transaction);
        return kind === 'tracked' || kind === 'history' || kind === 'held';
      },
      onError: (error) => undo.noteHistoryCaptureFailure(error),
    });
    this.historyRecorderCleanup = () => {
      detachCompact();
      detachResources();
    };

    attachAtomic(this);
    this.tokenMirror = new CompactTokenMirror(compact, { origin: this });
    this._tokenStore = this.tokenMirror.tokenStore;
    this._tokenThemeStore = new TokenThemeStore(this._tokenStore);
    this._programs = new CompactProgramRegistry(compact, this);
    this.undoDiagnosticsCleanup = this._undo.on('stack-item-popped', () => {
      refreshPropertySourceDiagnostics(this);
    });
    this.runtimeInitialized = true;
  }

  private bindCanonicalRoots(): void {
    if (this.roots) return;
    this.roots = bindWorkspaceRoots(this.ydoc);
  }

  private requireRoots(): WorkspaceRoots {
    if (!this.roots) {
      throw new Error(
        'WorkspaceDoc roots are unavailable before schema initialization',
      );
    }
    return this.roots;
  }

  private runtimeAttachmentState(): WorkspaceRuntimeAttachmentState {
    return {
      pageObserverAttached: this._pages.isPageObserverAttached(),
      undoInitialized: this._undo !== null,
      tokenStoreInitialized: this._tokenStore !== null,
    };
  }
}

/** The roots a compact-backed document keeps in its resource Y.Doc. */
const RESOURCE_ROOTS = [
  IMAGES,
  FONTS,
  FONT_BODIES,
  PLUGIN_DATA,
  CANDIDATE_COMMITS,
  DESIGN_AGENT_COMMITS,
] as const;

/** Deep-copy the resource roots of one Y.Doc into another (bootstrap origin). */
function copyResourceRoots(source: Y.Doc, target: Y.Doc): void {
  target.transact(() => {
    for (const name of RESOURCE_ROOTS) {
      const from = source.share.get(name);
      if (!(from instanceof Y.Map) || from.size === 0) continue;
      const to = target.getMap<unknown>(name);
      from.forEach((value, key) => to.set(key, cloneYValue(value)));
    }
  }, COMPACT_BOOTSTRAP_ORIGIN);
}

function uint8ArraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

function createDeferred(): {
  promise: Promise<void>;
  resolve(): void;
  reject(error: unknown): void;
} {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}
