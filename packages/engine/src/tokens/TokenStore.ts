/**
 * Yjs-backed TokenStore adapter. Backing: six top-level Y.Maps —
 * `tokenSets`, `tokens` (flat TokenId → record carrying its `setId`),
 * `themes`, `themeGroups`, `activeThemes` (themeGroupId → themeId), and
 * `tokenSetStatuses` (setId → status). Tokens of documents written before the
 * flat root still live nested in their Set's `tokens` map and are read from
 * there; see `keys.ts`.
 * Each record is a shallow Y.Map with `sys:*` identity + one bare JSON body
 * field per domain concept (see §3.7 of the spec).
 *
 * `activeThemes` and `tokenSetStatuses` live inside the Y.Doc (shared across
 * clients) — theme context is part of the document, not per-user UI state.
 *
 * Resolver cache: `flatContext` + `enabledPaths` are lazily rebuilt and
 * invalidated on any observer tick. Cheap for typical workspaces.
 */

import * as Y from 'yjs';
import { createCacheScope } from '@repo/shared';
import type {
  ResolvedValue,
  TokenSetStatus,
  Token,
  TokenThemeGroup,
  TokenBatchRenameMove,
  TokenBatchRenameResult,
  TokenBatchDuplicateInput,
  TokenBatchDuplicateResult,
  TokenBatchRemoveInput,
  TokenBatchRemoveResult,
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
  TokenTheme,
  TokenPathResult,
  TokenRemoveResult,
  TokenRenameResult,
  TokenSet,
  TokenStoreOptions,
  TokenWriteRecord,
  TokenWriteResult,
} from './types';
import type {
  TokenThemeGroupRecordCreateResult,
  TokenThemeGroupRecordUpdateResult,
  TokenThemeRecordCreateResult,
  TokenThemeRecordUpdateResult,
  TokenNameConflictState,
  TokenSetCreateResult,
  TokenSetReorderResult,
  TokenSetUpdateResult,
} from './conflicts';
import type { ResolutionResult, TokenResolutionContext } from './resolution';
import { sortedEntriesBySysIndex } from '../crdt/FractionalIndex';
import { DEFAULT_BASE_FONT_SIZE } from './narrowing';
import { createTokenId } from './identity';
import { NameOwnershipIndex } from './NameOwnershipIndex';
import { emptyPersistentOrderedMap } from '../collections/PersistentOrderedMap';
import {
  TokenPreviewStore,
  type TokenPreviewOwner,
} from './preview/TokenPreviewStore';
import { TokenDependencyIndex } from './TokenDependencyIndex';
import type { TokenResolutionEnvironment } from './resolutionEnvironment';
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
import type { TokenSetState } from './tokenSetState';
import type { TokenStoreInternals } from './tokenStoreInternals';
import { hydrateTokenStoreState } from './hydrateTokenStore';
import { UngroupedThemeGroups } from './ungroupedThemes';
import { installPreviewSync } from './tokenStorePreviewSync';
import { onSetsChanged } from './observers/onSetsChanged';
import { onFlatTokensChanged } from './observers/onFlatTokensChanged';
import { FlatTokenState } from './flatTokenState';
import { TOKENS_ROOT } from './keys';
import {
  onActiveTokenThemesChanged,
  onTokenThemeGroupsChanged,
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
} from './ops/tokenOps';
import {
  duplicateTokenAsNew,
  duplicateTokensBatch,
  moveToken,
} from './ops/tokenMoveOps';
import {
  preflightRenameTokensBatch,
  preflightTokenRename,
  renameToken,
  renameTokensBatch,
} from './ops/renameOps';
import {
  addTokenThemeGroup,
  addTokenTheme,
  clearActiveTokenTheme,
  clearAllActiveTokenThemes,
  removeTokenThemeGroup,
  removeTokenTheme,
  setActiveTokenTheme,
  updateTokenThemeGroup,
  updateTokenTheme,
} from './ops/tokenThemeOps';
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
  ActiveTokenThemeChange,
  TokenRecordChange,
  TokenStoreChange,
} from './storeChanges';
export type {
  TokenResolutionSnapshot,
  TokenResolutionSnapshotOptions,
  TokenPreviewSelection,
} from './ResolutionCache';

export class TokenStore {
  private readonly ydoc: Y.Doc;
  private readonly ySets: Y.Map<Y.Map<unknown>>;
  private readonly yTokens: Y.Map<Y.Map<unknown>>;
  private readonly yTokenThemes: Y.Map<Y.Map<unknown>>;
  private readonly yTokenThemeGroups: Y.Map<Y.Map<unknown>>;
  private readonly yActiveTokenThemes: Y.Map<string>;
  private readonly ySetStatuses: Y.Map<string>;
  private readonly origin: unknown;
  private readonly tokenIdGenerator: () => string;
  private readonly onTokenStoreWork: TokenStoreOptions['onTokenStoreWork'];
  private readonly previewStore: TokenPreviewStore;
  private readonly unsubscribePreviews: () => void;

  private readonly setStates = new Map<string, TokenSetState>();
  private readonly flatTokens = new FlatTokenState();
  /** Transactions whose observer phase is one notification batch (see constructor). */
  private observerPhaseBatches = 0;
  private setSnapshots = emptyPersistentOrderedMap<
    string,
    MaterializedTokenSet
  >();
  private tokenThemeShadow = emptyPersistentOrderedMap<string, TokenTheme>();
  private tokenThemeGroupShadow = emptyPersistentOrderedMap<
    string,
    TokenThemeGroup
  >();
  private activeTokenThemesShadow = emptyPersistentOrderedMap<string, string>();
  private readonly ownershipIndex: NameOwnershipIndex;
  private readonly resolutionCache: ResolutionCache;

  private readonly cacheScope = createCacheScope();
  private readonly ungroupedThemeGroups = new UngroupedThemeGroups(
    this.cacheScope,
  );
  private readonly setOrderCache = this.cacheScope.slot<
    readonly string[] | null
  >(null);

  private baseFontSize = DEFAULT_BASE_FONT_SIZE;
  private versionCounter = 0;
  private storeVersionCounter = 0;
  private notificationBatchDepth = 0;
  private pendingChange: MutableTokenStoreChange | null = null;

  private readonly listeners = new Set<Listener>();
  private readonly dependencyIndex = new TokenDependencyIndex();

  private readonly setsObserver: (
    events: Y.YEvent<Y.AbstractType<unknown>>[],
  ) => void;
  private readonly flatTokensObserver: (
    events: Y.YEvent<Y.AbstractType<unknown>>[],
  ) => void;
  private readonly beforeObserverCalls: (transaction: Y.Transaction) => void;
  private readonly afterTransaction: () => void;
  private readonly tokenThemesObserver: (
    events: Y.YEvent<Y.AbstractType<unknown>>[],
  ) => void;
  private readonly tokenThemeGroupsObserver: (
    events: Y.YEvent<Y.AbstractType<unknown>>[],
  ) => void;
  private readonly activeTokenThemesObserver: (
    event: Y.YMapEvent<string>,
  ) => void;
  private readonly setStatusesObserver: (event: Y.YMapEvent<string>) => void;

  /** Facade context handed to every extracted op + observer. Built once below. */
  private readonly internals: TokenStoreInternals;

  constructor(
    ydoc: Y.Doc,
    ySets: Y.Map<Y.Map<unknown>>,
    yTokenThemes: Y.Map<Y.Map<unknown>>,
    yTokenThemeGroups: Y.Map<Y.Map<unknown>>,
    yActiveTokenThemes: Y.Map<string>,
    ySetStatuses: Y.Map<string>,
    origin: unknown,
    options: TokenStoreOptions = {},
  ) {
    this.ydoc = ydoc;
    this.ySets = ySets;
    this.yTokens =
      options.tokensRoot ?? ydoc.getMap<Y.Map<unknown>>(TOKENS_ROOT);
    this.yTokenThemes = yTokenThemes;
    this.yTokenThemeGroups = yTokenThemeGroups;
    this.yActiveTokenThemes = yActiveTokenThemes;
    this.ySetStatuses = ySetStatuses;
    this.origin = origin;
    this.tokenIdGenerator = options.tokenIdGenerator ?? createTokenId;
    this.onTokenStoreWork = options.onTokenStoreWork;
    this.previewStore = options.previewStore ?? new TokenPreviewStore();
    this.resolutionCache = new ResolutionCache(
      {
        getStoreVersion: () => this.storeVersionCounter,
        getBaseFontSize: () => this.baseFontSize,
        getSetOrder: () => this.getSetOrder(),
        getTokenSetStatus: (setId) => this.getTokenSetStatus(setId),
        getSetState: (setId) => this.setStates.get(setId),
        setIds: () => this.setStates.keys(),
        getTokenLocation: (tokenId) => this.getTokenLocation(tokenId),
        getTokenAtPath: (setId, path) => this.getTokenAtPath(setId, path),
        getActiveModes: () => this.activeTokenThemesShadow,
        forEachActiveMode: (cb) =>
          this.yActiveTokenThemes.forEach((themeId, themeGroupId) =>
            cb(themeId, themeGroupId),
          ),
        getMode: (themeId) => this.tokenThemeShadow.get(themeId),
        getCollection: (themeGroupId) => this.getTokenThemeGroup(themeGroupId),
      },
      this.previewStore,
    );

    this.ownershipIndex = new NameOwnershipIndex(
      options.onOwnershipIndexRebuild,
    );
    const shadows = hydrateTokenStoreState({
      ySets: this.ySets,
      yTokens: this.yTokens,
      flatTokens: this.flatTokens,
      yTokenThemes: this.yTokenThemes,
      yTokenThemeGroups: this.yTokenThemeGroups,
      yActiveTokenThemes: this.yActiveTokenThemes,
      setStates: this.setStates,
      ownershipIndex: this.ownershipIndex,
      dependencyIndex: this.dependencyIndex,
      previewStore: this.previewStore,
    });
    this.setSnapshots = shadows.setSnapshots;
    this.tokenThemeShadow = shadows.tokenThemeShadow;
    this.tokenThemeGroupShadow = shadows.tokenThemeGroupShadow;
    this.activeTokenThemesShadow = shadows.activeTokenThemesShadow;

    this.internals = {
      ydoc: this.ydoc,
      ySets: this.ySets,
      yTokens: this.yTokens,
      yTokenThemes: this.yTokenThemes,
      yTokenThemeGroups: this.yTokenThemeGroups,
      yActiveTokenThemes: this.yActiveTokenThemes,
      ySetStatuses: this.ySetStatuses,
      origin: this.origin,
      ownershipIndex: this.ownershipIndex,
      dependencyIndex: this.dependencyIndex,
      previewStore: this.previewStore,
      resolutionCache: this.resolutionCache,
      tokenIdGenerator: this.tokenIdGenerator,
      onTokenStoreWork: this.onTokenStoreWork,
      setStates: this.setStates,
      flatTokens: this.flatTokens,
      getSetSnapshots: () => this.setSnapshots,
      setSetSnapshots: (next) => void (this.setSnapshots = next),
      getTokenThemeShadow: () => this.tokenThemeShadow,
      setTokenThemeShadow: (next) => void (this.tokenThemeShadow = next),
      getTokenThemeGroupShadow: () => this.tokenThemeGroupShadow,
      getTokenThemeGroups: () => this.getTokenThemeGroups(),
      setTokenThemeGroupShadow: (next) =>
        void (this.tokenThemeGroupShadow = next),
      getActiveTokenThemesShadow: () => this.activeTokenThemesShadow,
      setActiveModesShadow: (next) =>
        void (this.activeTokenThemesShadow = next),
      clearSetOrderCache: () => void (this.setOrderCache.current = null),
      getBaseFontSizeValue: () => this.baseFontSize,
      setBaseFontSizeValue: (value) => void (this.baseFontSize = value),
      bumpAndNotify: (input) => this.bumpAndNotify(input),
      batchNotifications: (fn) => this.batchNotifications(fn),
    };

    this.unsubscribePreviews = installPreviewSync(this.internals, (input) =>
      this.notifyPreviewChange(input),
    );

    this.setsObserver = (events) => onSetsChanged(this.internals, events);
    this.flatTokensObserver = (events) =>
      onFlatTokensChanged(this.internals, events);
    // A transaction that touches BOTH the Set records and the flat tokens
    // (create a Set with tokens, remove a Set, import, move a legacy nested
    // token) fires two deep observers. Each reconciles its half immediately,
    // but subscribers get ONE notification once both have run — never an
    // intermediate state with a Set and its tokens out of step. Yjs emits
    // `afterTransaction` after every observer, even when one throws.
    this.beforeObserverCalls = (transaction) => {
      if (
        !transactionTouchesRoot(transaction, this.ySets) ||
        !transactionTouchesRoot(transaction, this.yTokens)
      ) {
        return;
      }
      this.observerPhaseBatches += 1;
      this.notificationBatchDepth += 1;
    };
    this.afterTransaction = () => {
      if (this.observerPhaseBatches === 0) return;
      this.observerPhaseBatches -= 1;
      this.notificationBatchDepth -= 1;
      if (this.notificationBatchDepth === 0 && this.pendingChange) {
        this.emitChange(this.pendingChange);
      }
    };
    this.tokenThemesObserver = (events) =>
      onModesChanged(this.internals, events);
    this.tokenThemeGroupsObserver = (events) =>
      onTokenThemeGroupsChanged(this.internals, events);
    this.activeTokenThemesObserver = (event) =>
      onActiveTokenThemesChanged(this.internals, event);
    this.setStatusesObserver = (event) =>
      onSetStatusesChanged(this.internals, event);

    this.ydoc.on('beforeObserverCalls', this.beforeObserverCalls);
    this.ydoc.on('afterTransaction', this.afterTransaction);
    this.ySets.observeDeep(this.setsObserver);
    this.yTokens.observeDeep(this.flatTokensObserver);
    this.yTokenThemes.observeDeep(this.tokenThemesObserver);
    this.yTokenThemeGroups.observeDeep(this.tokenThemeGroupsObserver);
    this.yActiveTokenThemes.observe(this.activeTokenThemesObserver);
    this.ySetStatuses.observe(this.setStatusesObserver);
  }

  destroy(): void {
    this.ydoc.off('beforeObserverCalls', this.beforeObserverCalls);
    this.ydoc.off('afterTransaction', this.afterTransaction);
    this.ySets.unobserveDeep(this.setsObserver);
    this.yTokens.unobserveDeep(this.flatTokensObserver);
    this.yTokenThemes.unobserveDeep(this.tokenThemesObserver);
    this.yTokenThemeGroups.unobserveDeep(this.tokenThemeGroupsObserver);
    this.yActiveTokenThemes.unobserve(this.activeTokenThemesObserver);
    this.ySetStatuses.unobserve(this.setStatusesObserver);
    this.unsubscribePreviews();
    this.resolutionCache.dispose();
    this.cacheScope.dispose();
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
    if (!this.setOrderCache.current) {
      this.setOrderCache.current = Object.freeze(
        sortedEntriesBySysIndex(this.ySets).map(([id]) => id),
      );
    }
    return this.setOrderCache.current;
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

  updateSet(
    id: string,
    partial: Partial<Omit<TokenSet, 'id'>>,
  ): TokenSetUpdateResult {
    return updateSet(this.internals, id, partial);
  }

  removeSet(id: string): void {
    removeSet(this.internals, id);
  }

  reorderSets(newOrder: readonly string[]): TokenSetReorderResult {
    return reorderSets(this.internals, newOrder);
  }

  /** Effective status: the active Token Theme's union, else the manual fallback. */
  getTokenSetStatus(id: string): TokenSetStatus {
    return getTokenSetStatus(this.internals, id);
  }

  /** Persisted manual fallback, independent of active Token Theme selections. */
  getManualTokenSetStatus(id: string): TokenSetStatus {
    return getManualTokenSetStatus(this.internals, id);
  }

  /**
   * Assert a manual status. This IS the act of saying the document no longer
   * derives statuses from a Token Theme, so it clears every active Token Theme.
   * Seeding a NEW Set's fallback goes through `addSet`'s `status` option
   * instead.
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

  getTokenPathIndex(): ReadonlyMap<
    string,
    ReadonlyMap<string, readonly TokenId[]>
  > {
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

  removeTokensBatch(
    inputs: readonly TokenBatchRemoveInput[],
  ): TokenBatchRemoveResult {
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

  duplicateTokenAsNew(input: TokenBatchDuplicateInput): TokenDuplicateResult {
    return duplicateTokenAsNew(this.internals, input);
  }

  duplicateTokensBatch(
    inputs: readonly TokenBatchDuplicateInput[],
  ): TokenBatchDuplicateResult {
    return duplicateTokensBatch(this.internals, inputs);
  }

  // --- Token Themes ---

  getTokenTheme(id: string): TokenTheme | undefined {
    return this.tokenThemeShadow.get(id);
  }

  getTokenThemes(): ReadonlyMap<string, TokenTheme> {
    return this.tokenThemeShadow;
  }

  addTokenTheme(mode: TokenTheme): TokenThemeRecordCreateResult {
    return addTokenTheme(this.internals, mode);
  }

  updateTokenTheme(
    id: string,
    partial: Partial<Omit<TokenTheme, 'id'>>,
  ): TokenThemeRecordUpdateResult {
    return updateTokenTheme(this.internals, id, partial);
  }

  removeTokenTheme(id: string): void {
    removeTokenTheme(this.internals, id);
  }

  // --- Token Theme Groups ---

  getTokenThemeGroup(id: string): TokenThemeGroup | undefined {
    return this.getTokenThemeGroups().get(id);
  }

  getTokenThemeGroups(): ReadonlyMap<string, TokenThemeGroup> {
    return this.ungroupedThemeGroups.get(
      this.tokenThemeGroupShadow,
      this.tokenThemeShadow,
    );
  }

  addTokenThemeGroup(
    collection: TokenThemeGroup,
  ): TokenThemeGroupRecordCreateResult {
    return addTokenThemeGroup(this.internals, collection);
  }

  updateTokenThemeGroup(
    id: string,
    partial: Partial<Omit<TokenThemeGroup, 'id'>>,
  ): TokenThemeGroupRecordUpdateResult {
    return updateTokenThemeGroup(this.internals, id, partial);
  }

  removeTokenThemeGroup(id: string): void {
    removeTokenThemeGroup(this.internals, id);
  }

  // --- Active Token Themes (shared in Y.Doc) ---

  getActiveTokenThemes(): ReadonlyMap<string, string> {
    return this.activeTokenThemesShadow;
  }

  setActiveTokenTheme(themeGroupId: string, themeId: string): void {
    setActiveTokenTheme(this.internals, themeGroupId, themeId);
  }

  clearActiveTokenTheme(themeGroupId: string): void {
    clearActiveTokenTheme(this.internals, themeGroupId);
  }

  clearAllActiveTokenThemes(): void {
    clearAllActiveTokenThemes(this.internals);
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

  /**
   * The cached flat context as a resolution context for this document — the
   * one to resolve through when displaying a value, since it carries this
   * document's base font size and `getFlatContext()`'s bare map cannot.
   */
  getFlatResolutionContext(): TokenResolutionContext {
    return this.resolutionCache.getFlatResolutionContext();
  }

  getResolutionSnapshot(
    options: TokenResolutionSnapshotOptions = {},
  ): TokenResolutionSnapshot {
    return this.resolutionCache.getResolutionSnapshot(options);
  }

  /**
   * The inputs every resolution context reads, for `diffTokenResolutionEnvironments`.
   * O(Tokens + Token Themes); read before and after a change in one task.
   */
  captureResolutionEnvironment(
    options: Pick<
      TokenResolutionSnapshotOptions,
      'excludePreviewOwner' | 'previewSelection'
    > = {},
  ): TokenResolutionEnvironment {
    const setOrder = this.getSetOrder();
    return {
      baseFontSize: this.getBaseFontSize(),
      setOrder,
      manualStatuses: new Map(
        setOrder.map((setId) => [setId, this.getManualTokenSetStatus(setId)]),
      ),
      tokensBySet: this.resolutionCache.effectiveTokensBySet(options),
      themes: new Map(this.getTokenThemes()),
      groups: new Map(this.getTokenThemeGroups()),
      activeThemes: new Map(this.getActiveTokenThemes()),
    };
  }

  getAffectedTokenPaths(
    changedPaths: Iterable<string>,
    options?: TokenResolutionSnapshotOptions,
  ): readonly string[] {
    const selection = options?.previewSelection;
    // The live index follows every draft; a lens that excludes one reads that owner's canonical references.
    if (
      selection ||
      (options?.excludePreviewOwner !== undefined &&
        this.getPreviewStore().hasPreviews())
    ) {
      const index = new TokenDependencyIndex();
      index.rebuild(
        [...this.getSets()].flatMap(([, set]) =>
          [...set.tokens.values()].map((token) =>
            selection?.kind === 'canonical'
              ? token
              : selection?.kind === 'owner'
                ? this.getPreviewStore().getForOwner(token, selection.owner)
                : this.getPreviewStore().getEffective(
                    token,
                    options?.excludePreviewOwner,
                  ),
          ),
        ),
      );
      return index.getAffectedPaths(changedPaths);
    }
    return this.dependencyIndex.getAffectedPaths(changedPaths);
  }

  /**
   * Per-node context for tokens resolution where the caller provides a map
   * of `themeGroupId → themeId` overrides that take precedence over the global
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
    return this.resolutionCache.getContextWithOverrides(
      overrides,
      excludePreviewOwner,
    );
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

  private enqueueChange(
    input: TokenStoreChangeInput,
    canonical: boolean,
  ): void {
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

/** Whether `transaction` changed `root` or anything nested under it. */
function transactionTouchesRoot(
  transaction: Y.Transaction,
  root: object,
): boolean {
  for (const type of transaction.changed.keys()) {
    let current: object = type;
    let item = type._item;
    while (item !== null) {
      const parent = item.parent;
      if (!(parent instanceof Y.AbstractType)) break;
      current = parent;
      item = parent._item;
    }
    if (current === root) return true;
  }
  return false;
}
