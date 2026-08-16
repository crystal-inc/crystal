/**
 * Yjs-backed TokenStore adapter. Backing: five top-level Y.Maps —
 * `sets`, `modes`, `collections`,
 * `activeModes` (collectionId → modeId), and `setStatuses` (setId → status).
 * Each record is a shallow Y.Map with `sys:*` identity + one bare JSON body
 * field per domain concept (see §3.7 of the spec).
 *
 * `activeModes` and `setStatuses` live inside the Y.Doc (shared across
 * clients) — theme context is part of the document, not per-user UI state.
 *
 * Resolver cache: `flatContext` + `enabledPaths` are lazily rebuilt and
 * invalidated on any observer tick. Cheap for typical workspaces.
 */

import * as Y from 'yjs';
import type {
  ResolvedValue,
  TokenSetStatus,
  Token,
  ThemeGroup,
  TokenBatchRenameMove,
  TokenBatchRenameResult,
  TokenBatchDuplicateInput,
  TokenBatchDuplicateResult,
  TokenBatchRemoveInput,
  TokenBatchRemoveResult,
  TokenDuplicateInput,
  TokenDuplicateResult,
  TokenId,
  TokenIdentityPolicy,
  TokenImportPlan,
  TokenLocation,
  TokenLocationResult,
  MaterializedToken,
  MaterializedTokenSet,
  TokenMoveInput,
  TokenMoveResult,
  Theme,
  TokenPathResult,
  TokenRemoveResult,
  TokenRenameResult,
  TokenSet,
  TokenStoreOptions,
  TokenWriteRecord,
  TokenWriteResult,
} from './types';
import type {
  ThemeGroupRecordCreateResult,
  ThemeGroupRecordUpdateResult,
  ThemeRecordCreateResult,
  ThemeRecordUpdateResult,
  TokenNameConflictState,
  TokenSetCreateResult,
  TokenSetReorderResult,
  TokenSetUpdateResult,
} from './conflicts';
import type {
  ResolutionResult,
  TokenResolutionContext,
} from './resolution';
import { sortedEntriesBySysIndex } from '../crdt/FractionalIndex';
import { createTokenId } from './identity';
import { NameOwnershipIndex } from './NameOwnershipIndex';
import { emptyPersistentOrderedMap } from '../collections/PersistentOrderedMap';
import {
  TokenPreviewStore,
  type TokenPreviewOwner,
} from './preview/VariablePreviewStore';
import { TokenDependencyIndex } from './VariableDependencyIndex';
import {
  createMutableTokenStoreChange,
  materializeTokenStoreChange,
  mergeTokenStoreChange,
  type Listener,
  type MutableTokenStoreChange,
  type TokenStoreChangeInput,
} from './storeChanges';
import {
  ResolutionCache,
  type TokenResolutionSnapshot,
  type TokenResolutionSnapshotOptions,
} from './ResolutionCache';
import type { TokenSetState } from './variableSetState';
import type { TokenStoreInternals } from './variableStoreInternals';
import { hydrateTokenStoreState } from './hydrateVariableStore';
import { installPreviewSync } from './variableStorePreviewSync';
import { onSetsChanged } from './observers/onSetsChanged';
import {
  onActiveModesChanged,
  onCollectionsChanged,
  onModesChanged,
  onSetStatusesChanged,
} from './observers/changeObservers';
import {
  addSet,
  removeSet,
  reorderSets,
  setTokenSetStatus,
  updateSet,
  type AddSetOptions,
} from './ops/setOps';
import { commitImportPlan, setBaseFontSize } from './ops/storeOps';
import {
  preflightTokenWrite,
  removeToken,
  removeTokensBatch,
  setToken,
} from './ops/variableOps';
import {
  duplicateTokenAsNew,
  duplicateTokensBatch,
  moveToken,
} from './ops/variableMoveOps';
import {
  preflightRenameTokensBatch,
  preflightTokenRename,
  renameToken,
  renameTokensBatch,
} from './ops/renameOps';
import {
  addThemeGroup,
  addTheme,
  clearActiveTheme,
  clearAllActiveThemes,
  removeThemeGroup,
  removeTheme,
  setActiveTheme,
  updateThemeGroup,
  updateTheme,
} from './ops/modeOps';
import {
  allocateTokenIdentities,
  chooseTokenIdentity,
  getNameConflicts,
  getManualTokenSetStatus,
  getTokenSetStatus,
  getToken,
  getTokenAtPath,
  getTokenLocation,
  getTokenLocationConflicts,
  getTokenLocationIndex,
  getTokenNameConflicts,
  getTokenPathIndex,
} from './queries';

export type {
  TokenActiveModeChange,
  TokenRecordChange,
  TokenStoreChange,
} from './storeChanges';
export type {
  TokenResolutionSnapshot,
  TokenResolutionSnapshotOptions,
} from './ResolutionCache';

export class TokenStore {
  private readonly ydoc: Y.Doc;
  private readonly ySets: Y.Map<Y.Map<unknown>>;
  private readonly yModes: Y.Map<Y.Map<unknown>>;
  private readonly yCollections: Y.Map<Y.Map<unknown>>;
  private readonly yActiveModes: Y.Map<string>;
  private readonly ySetStatuses: Y.Map<string>;
  private readonly origin: unknown;
  private readonly tokenIdGenerator: () => string;
  private readonly onTokenStoreWork: TokenStoreOptions['onTokenStoreWork'];
  private readonly previewStore: TokenPreviewStore;
  private readonly unsubscribePreviews: () => void;

  private readonly setStates = new Map<string, TokenSetState>();
  private setSnapshots = emptyPersistentOrderedMap<string, MaterializedTokenSet>();
  private modeShadow = emptyPersistentOrderedMap<string, Theme>();
  private collectionShadow = emptyPersistentOrderedMap<string, ThemeGroup>();
  private activeModesShadow = emptyPersistentOrderedMap<string, string>();
  private readonly ownershipIndex: NameOwnershipIndex;
  private readonly resolutionCache: ResolutionCache;

  private setOrderCache: readonly string[] | null = null;

  private baseFontSize = 16;
  private versionCounter = 0;
  private storeVersionCounter = 0;
  private notificationBatchDepth = 0;
  private pendingChange: MutableTokenStoreChange | null = null;

  private readonly listeners = new Set<Listener>();
  private readonly dependencyIndex = new TokenDependencyIndex();

  private readonly setsObserver: (events: Y.YEvent<Y.AbstractType<unknown>>[]) => void;
  private readonly modesObserver: (events: Y.YEvent<Y.AbstractType<unknown>>[]) => void;
  private readonly collectionsObserver: (events: Y.YEvent<Y.AbstractType<unknown>>[]) => void;
  private readonly activeModesObserver: (event: Y.YMapEvent<string>) => void;
  private readonly setStatusesObserver: (event: Y.YMapEvent<string>) => void;

  /** Facade context handed to every extracted op + observer. Built once below. */
  private readonly internals: TokenStoreInternals;

  constructor(
    ydoc: Y.Doc,
    ySets: Y.Map<Y.Map<unknown>>,
    yModes: Y.Map<Y.Map<unknown>>,
    yCollections: Y.Map<Y.Map<unknown>>,
    yActiveModes: Y.Map<string>,
    ySetStatuses: Y.Map<string>,
    origin: unknown,
    options: TokenStoreOptions = {},
  ) {
    this.ydoc = ydoc;
    this.ySets = ySets;
    this.yModes = yModes;
    this.yCollections = yCollections;
    this.yActiveModes = yActiveModes;
    this.ySetStatuses = ySetStatuses;
    this.origin = origin;
    this.tokenIdGenerator = options.tokenIdGenerator ?? createTokenId;
    this.onTokenStoreWork = options.onTokenStoreWork;
    this.previewStore = options.previewStore ?? new TokenPreviewStore();
    this.resolutionCache = new ResolutionCache(
      {
        getStoreVersion: () => this.storeVersionCounter,
        getSetOrder: () => this.getSetOrder(),
        getTokenSetStatus: (setId) => this.getTokenSetStatus(setId),
        getSetState: (setId) => this.setStates.get(setId),
        setIds: () => this.setStates.keys(),
        getTokenLocation: (tokenId) => this.getTokenLocation(tokenId),
        getTokenAtPath: (setId, path) => this.getTokenAtPath(setId, path),
        getActiveModes: () => this.activeModesShadow,
        forEachActiveMode: (cb) =>
          this.yActiveModes.forEach((modeId, collectionId) => cb(modeId, collectionId)),
        getMode: (modeId) => this.modeShadow.get(modeId),
        getCollection: (collectionId) => this.collectionShadow.get(collectionId),
      },
      this.previewStore,
    );

    this.ownershipIndex = new NameOwnershipIndex(options.onOwnershipIndexRebuild);
    const shadows = hydrateTokenStoreState({
      ySets: this.ySets,
      yModes: this.yModes,
      yCollections: this.yCollections,
      yActiveModes: this.yActiveModes,
      setStates: this.setStates,
      ownershipIndex: this.ownershipIndex,
      dependencyIndex: this.dependencyIndex,
      previewStore: this.previewStore,
    });
    this.setSnapshots = shadows.setSnapshots;
    this.modeShadow = shadows.modeShadow;
    this.collectionShadow = shadows.collectionShadow;
    this.activeModesShadow = shadows.activeModesShadow;

    this.internals = {
      ydoc: this.ydoc,
      ySets: this.ySets,
      yModes: this.yModes,
      yCollections: this.yCollections,
      yActiveModes: this.yActiveModes,
      ySetStatuses: this.ySetStatuses,
      origin: this.origin,
      ownershipIndex: this.ownershipIndex,
      dependencyIndex: this.dependencyIndex,
      previewStore: this.previewStore,
      resolutionCache: this.resolutionCache,
      tokenIdGenerator: this.tokenIdGenerator,
      onTokenStoreWork: this.onTokenStoreWork,
      setStates: this.setStates,
      getSetSnapshots: () => this.setSnapshots,
      setSetSnapshots: (next) => void (this.setSnapshots = next),
      getModeShadow: () => this.modeShadow,
      setModeShadow: (next) => void (this.modeShadow = next),
      getCollectionShadow: () => this.collectionShadow,
      setCollectionShadow: (next) => void (this.collectionShadow = next),
      getActiveModesShadow: () => this.activeModesShadow,
      setActiveModesShadow: (next) => void (this.activeModesShadow = next),
      clearSetOrderCache: () => void (this.setOrderCache = null),
      getBaseFontSizeValue: () => this.baseFontSize,
      setBaseFontSizeValue: (value) => void (this.baseFontSize = value),
      bumpAndNotify: (input) => this.bumpAndNotify(input),
      batchNotifications: (fn) => this.batchNotifications(fn),
    };

    this.unsubscribePreviews = installPreviewSync(this.internals, (input) =>
      this.notifyPreviewChange(input),
    );

    this.setsObserver = (events) => onSetsChanged(this.internals, events);
    this.modesObserver = (events) => onModesChanged(this.internals, events);
    this.collectionsObserver = (events) => onCollectionsChanged(this.internals, events);
    this.activeModesObserver = (event) => onActiveModesChanged(this.internals, event);
    this.setStatusesObserver = (event) => onSetStatusesChanged(this.internals, event);

    this.ySets.observeDeep(this.setsObserver);
    this.yModes.observeDeep(this.modesObserver);
    this.yCollections.observeDeep(this.collectionsObserver);
    this.yActiveModes.observe(this.activeModesObserver);
    this.ySetStatuses.observe(this.setStatusesObserver);
  }

  destroy(): void {
    this.ySets.unobserveDeep(this.setsObserver);
    this.yModes.unobserveDeep(this.modesObserver);
    this.yCollections.unobserveDeep(this.collectionsObserver);
    this.yActiveModes.unobserve(this.activeModesObserver);
    this.ySetStatuses.unobserve(this.setStatusesObserver);
    this.unsubscribePreviews();
  }

  // --- Version / subscribe ---

  getVersion(): number {
    return this.versionCounter;
  }

  getPreviewStore(): TokenPreviewStore {
    return this.previewStore;
  }

  getStoreVersion(): number {
    return this.storeVersionCounter;
  }

  subscribe(cb: Listener): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  // --- Sets ---

  getSets(): ReadonlyMap<string, MaterializedTokenSet> {
    return this.setSnapshots;
  }

  getSet(id: string): MaterializedTokenSet | undefined {
    return this.setSnapshots.get(id);
  }

  getSetOrder(): readonly string[] {
    if (!this.setOrderCache) {
      this.setOrderCache = Object.freeze(sortedEntriesBySysIndex(this.ySets).map(([id]) => id));
    }
    return this.setOrderCache;
  }

  addSet(set: TokenSet, options?: AddSetOptions): TokenSetCreateResult {
    return addSet(this.internals, set, options);
  }

  /** Apply a completely preflighted import graph in one non-branching Yjs transaction. */
  applyImportPlan(plan: TokenImportPlan): void {
    commitImportPlan(this.internals, plan, false);
  }

  /** Atomically replace every token domain with a completely preflighted graph. */
  replaceWithImportPlan(plan: TokenImportPlan): void {
    commitImportPlan(this.internals, plan, true);
  }

  updateSet(id: string, partial: Partial<Omit<TokenSet, 'id'>>): TokenSetUpdateResult {
    return updateSet(this.internals, id, partial);
  }

  removeSet(id: string): void {
    removeSet(this.internals, id);
  }

  reorderSets(newOrder: readonly string[]): TokenSetReorderResult {
    return reorderSets(this.internals, newOrder);
  }

  /** Effective status: the active Theme's union, else the manual fallback. */
  getTokenSetStatus(id: string): TokenSetStatus {
    return getTokenSetStatus(this.internals, id);
  }

  /** Persisted manual fallback, independent of active Theme selections. */
  getManualTokenSetStatus(id: string): TokenSetStatus {
    return getManualTokenSetStatus(this.internals, id);
  }

  /**
   * Assert a manual status. This IS the act of saying the document no longer
   * derives statuses from a Theme, so it clears every active Theme. Seeding a
   * NEW Set's fallback goes through `addSet`'s `status` option instead.
   */
  setTokenSetStatus(id: string, status: TokenSetStatus): void {
    setTokenSetStatus(this.internals, id, status);
  }

  // --- Tokens inside a set ---

  getTokenLocation(tokenId: TokenId): TokenLocationResult {
    return getTokenLocation(this.internals, tokenId);
  }

  getTokenLocationConflicts(): readonly Extract<
    TokenLocationResult,
    { readonly kind: 'TokenLocationConflict' }
  >[] {
    return getTokenLocationConflicts(this.internals);
  }

  getTokenAtPath(setId: string, path: string): TokenPathResult {
    return getTokenAtPath(this.internals, setId, path);
  }

  getTokenNameConflicts(): readonly Extract<
    TokenPathResult,
    { readonly kind: 'TokenNameConflict' }
  >[] {
    return getTokenNameConflicts(this.internals);
  }

  getNameConflicts(): readonly TokenNameConflictState[] {
    return getNameConflicts(this.internals);
  }

  getTokenLocationIndex(): ReadonlyMap<TokenId, readonly TokenLocation[]> {
    return getTokenLocationIndex(this.internals);
  }

  getTokenPathIndex(): ReadonlyMap<string, ReadonlyMap<string, readonly TokenId[]>> {
    return getTokenPathIndex(this.internals);
  }

  getToken(tokenId: TokenId): MaterializedToken | undefined {
    return getToken(this.internals, tokenId);
  }

  setToken(
    setId: string,
    tokenId: TokenId,
    token: TokenWriteRecord,
  ): TokenWriteResult {
    return setToken(this.internals, setId, tokenId, token);
  }

  preflightTokenWrite(
    setId: string,
    tokenId: TokenId,
    token: TokenWriteRecord,
  ): TokenWriteResult {
    return preflightTokenWrite(this.internals, setId, tokenId, token);
  }

  removeToken(tokenId: TokenId): TokenRemoveResult {
    return removeToken(this.internals, tokenId);
  }

  removeTokensBatch(inputs: readonly TokenBatchRemoveInput[]): TokenBatchRemoveResult {
    return removeTokensBatch(this.internals, inputs);
  }

  /**
   * Minimal rename — moves the Y.Map entry to a new key. Consumer rewriting
   * (other tokens' `{refs}` and node bindings) lives in pure engine
   * helpers and is invoked by higher-level store actions, not by this
   * method.
   */
  renameToken(
    tokenId: TokenId,
    expectedPath: string,
    newPath: string,
  ): TokenRenameResult {
    return renameToken(this.internals, tokenId, expectedPath, newPath);
  }

  /**
   * Atomically rename a complete set-local move plan. Every source and final
   * destination is validated against one current snapshot before the single
   * synchronous Yjs transaction begins, including destinations vacated by
   * another move in the same plan.
   */
  renameTokensBatch(
    setId: string,
    moves: readonly TokenBatchRenameMove[],
  ): TokenBatchRenameResult {
    return renameTokensBatch(this.internals, setId, moves);
  }

  preflightRenameTokensBatch(
    setId: string,
    moves: readonly TokenBatchRenameMove[],
  ): TokenBatchRenameResult {
    return preflightRenameTokensBatch(this.internals, setId, moves);
  }

  preflightTokenRename(
    tokenId: TokenId,
    expectedPath: string,
    newPath: string,
  ): TokenRenameResult {
    return preflightTokenRename(this.internals, tokenId, expectedPath, newPath);
  }

  moveToken(input: TokenMoveInput): TokenMoveResult {
    return moveToken(this.internals, input);
  }

  chooseTokenIdentity(tokenId: TokenId, policy: TokenIdentityPolicy): TokenId {
    return chooseTokenIdentity(this.internals, tokenId, policy);
  }

  allocateTokenIdentities(count: number): readonly TokenId[] {
    return allocateTokenIdentities(this.internals, count);
  }

  duplicateTokenAsNew(input: TokenDuplicateInput): TokenDuplicateResult {
    return duplicateTokenAsNew(this.internals, input);
  }

  duplicateTokensBatch(
    inputs: readonly TokenBatchDuplicateInput[],
  ): TokenBatchDuplicateResult {
    return duplicateTokensBatch(this.internals, inputs);
  }

  // --- Modes ---

  getTheme(id: string): Theme | undefined {
    return this.modeShadow.get(id);
  }

  getThemes(): ReadonlyMap<string, Theme> {
    return this.modeShadow;
  }

  addTheme(mode: Theme): ThemeRecordCreateResult {
    return addTheme(this.internals, mode);
  }

  updateTheme(
    id: string,
    partial: Partial<Omit<Theme, 'id'>>,
  ): ThemeRecordUpdateResult {
    return updateTheme(this.internals, id, partial);
  }

  removeTheme(id: string): void {
    removeTheme(this.internals, id);
  }

  // --- Collections ---

  getThemeGroup(id: string): ThemeGroup | undefined {
    return this.collectionShadow.get(id);
  }

  getThemeGroups(): ReadonlyMap<string, ThemeGroup> {
    return this.collectionShadow;
  }

  addThemeGroup(collection: ThemeGroup): ThemeGroupRecordCreateResult {
    return addThemeGroup(this.internals, collection);
  }

  updateThemeGroup(
    id: string,
    partial: Partial<Omit<ThemeGroup, 'id'>>,
  ): ThemeGroupRecordUpdateResult {
    return updateThemeGroup(this.internals, id, partial);
  }

  removeThemeGroup(id: string): void {
    removeThemeGroup(this.internals, id);
  }

  // --- Active modes (shared in Y.Doc) ---

  getActiveThemes(): ReadonlyMap<string, string> {
    return this.activeModesShadow;
  }

  setActiveTheme(collectionId: string, modeId: string): void {
    setActiveTheme(this.internals, collectionId, modeId);
  }

  clearActiveTheme(collectionId: string): void {
    clearActiveTheme(this.internals, collectionId);
  }

  clearAllActiveThemes(): void {
    clearAllActiveThemes(this.internals);
  }

  // --- Resolver views (delegated to ResolutionCache) ---

  getFlatContext(): ReadonlyMap<string, Token> {
    return this.resolutionCache.getFlatContext();
  }

  getEnabledPaths(): ReadonlySet<string> {
    return this.resolutionCache.getEnabledPaths();
  }

  resolve(path: string): ResolutionResult<ResolvedValue> {
    return this.resolutionCache.resolve(path);
  }

  getResolutionContext(): TokenResolutionContext {
    return this.resolutionCache.getResolutionContext();
  }

  getResolutionSnapshot(
    options: TokenResolutionSnapshotOptions = {},
  ): TokenResolutionSnapshot {
    return this.resolutionCache.getResolutionSnapshot(options);
  }

  getAffectedTokenPaths(changedPaths: Iterable<string>): readonly string[] {
    return this.dependencyIndex.getAffectedPaths(changedPaths);
  }

  /**
   * Per-node context for tokens resolution where the caller provides a map
   * of `collectionId → modeId` overrides that take precedence over the global
   * active modes. Used by propagation when a node (or an ancestor frame) has
   * a `themeOverrides` component scoping that subtree to specific modes.
   *
   * Not cached — call sites are expected to be per-node and infrequent; a
   * worker-level cache on `overrides` signature would be premature here.
   *
   * If `overrides` is empty, returns the same shape as `getFlatContext()` /
   * `getEnabledPaths()` would (use those directly for that case).
   */
  getContextWithOverrides(overrides: Record<string, string>): {
    flatContext: ReadonlyMap<string, Token>;
    enabledPaths: ReadonlySet<string>;
  };
  getContextWithOverrides(
    overrides: Record<string, string>,
    excludePreviewOwner: TokenPreviewOwner | undefined,
  ): {
    flatContext: ReadonlyMap<string, Token>;
    enabledPaths: ReadonlySet<string>;
  };
  getContextWithOverrides(
    overrides: Record<string, string>,
    excludePreviewOwner?: TokenPreviewOwner,
  ): {
    flatContext: ReadonlyMap<string, Token>;
    enabledPaths: ReadonlySet<string>;
  } {
    return this.resolutionCache.getContextWithOverrides(overrides, excludePreviewOwner);
  }

  // --- Base font size ---

  getBaseFontSize(): number {
    return this.baseFontSize;
  }

  setBaseFontSize(v: number): void {
    setBaseFontSize(this.internals, v);
  }

  // --- Internals ---

  private bumpAndNotify(input: TokenStoreChangeInput): void {
    this.enqueueChange(input, true);
  }

  private notifyPreviewChange(input: TokenStoreChangeInput): void {
    this.enqueueChange(input, false);
  }

  private enqueueChange(input: TokenStoreChangeInput, canonical: boolean): void {
    const pending = this.pendingChange ?? createMutableTokenStoreChange();
    pending.canonicalChanged ||= canonical;
    mergeTokenStoreChange(pending, input);
    if (this.notificationBatchDepth > 0) {
      this.pendingChange = pending;
      return;
    }
    this.emitChange(pending);
  }

  private emitChange(change: MutableTokenStoreChange): void {
    this.pendingChange = null;
    if (change.canonicalChanged) this.storeVersionCounter++;
    this.versionCounter++;
    const materialized = materializeTokenStoreChange(
      change,
      this.versionCounter,
      this.storeVersionCounter,
      (paths) => this.getAffectedTokenPaths(paths),
    );
    for (const cb of [...this.listeners]) cb(materialized);
  }

  private batchNotifications<T>(fn: () => T): T {
    this.notificationBatchDepth += 1;
    try {
      return fn();
    } finally {
      this.notificationBatchDepth -= 1;
      if (this.notificationBatchDepth === 0 && this.pendingChange) {
        this.emitChange(this.pendingChange);
      }
    }
  }
}
