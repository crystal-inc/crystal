/**
 * Yjs-backed VariableStore adapter. Backing: five top-level Y.Maps —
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
  SetStatus,
  TokenSetStatus,
  Variable,
  VariableCollection,
  VariableBatchRenameMove,
  VariableBatchRenameResult,
  VariableBatchDuplicateInput,
  VariableBatchDuplicateResult,
  VariableBatchRemoveInput,
  VariableBatchRemoveResult,
  VariableDuplicateInput,
  VariableDuplicateResult,
  VariableId,
  VariableIdentityPolicy,
  VariableImportPlan,
  VariableLocation,
  VariableLocationResult,
  MaterializedVariable,
  MaterializedVariableSet,
  VariableMoveInput,
  VariableMoveResult,
  VariableMode,
  VariablePathResult,
  VariableRemoveResult,
  VariableRenameResult,
  VariableSet,
  VariableStoreOptions,
  VariableWriteRecord,
  VariableWriteResult,
} from './types';
import type {
  VariableCollectionCreateResult,
  VariableCollectionUpdateResult,
  VariableModeCreateResult,
  VariableModeUpdateResult,
  VariableNameConflictState,
  VariableSetCreateResult,
  VariableSetReorderResult,
  VariableSetUpdateResult,
} from './conflicts';
import type {
  ResolutionResult,
  VariableResolutionContext,
} from './resolution';
import { sortedEntriesBySysIndex } from '../crdt/FractionalIndex';
import { createVariableId } from './identity';
import { NameOwnershipIndex } from './NameOwnershipIndex';
import { emptyPersistentOrderedMap } from '../collections/PersistentOrderedMap';
import {
  VariablePreviewStore,
  type VariablePreviewOwner,
} from './preview/VariablePreviewStore';
import { VariableDependencyIndex } from './VariableDependencyIndex';
import {
  createMutableVariableStoreChange,
  materializeVariableStoreChange,
  mergeVariableStoreChange,
  type Listener,
  type MutableVariableStoreChange,
  type VariableStoreChangeInput,
} from './storeChanges';
import {
  ResolutionCache,
  type VariableResolutionSnapshot,
  type VariableResolutionSnapshotOptions,
} from './ResolutionCache';
import type { VariableSetState } from './variableSetState';
import type { VariableStoreInternals } from './variableStoreInternals';
import { hydrateVariableStoreState } from './hydrateVariableStore';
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
  setSetStatus,
  updateSet,
  type AddSetOptions,
} from './ops/setOps';
import { commitImportPlan, setBaseFontSize } from './ops/storeOps';
import {
  preflightVariableWrite,
  removeVariable,
  removeVariablesBatch,
  setVariable,
} from './ops/variableOps';
import {
  duplicateVariableAsNew,
  duplicateVariablesBatch,
  moveVariable,
} from './ops/variableMoveOps';
import {
  preflightRenameVariablesBatch,
  preflightVariableRename,
  renameVariable,
  renameVariablesBatch,
} from './ops/renameOps';
import {
  addVariableCollection,
  addVariableMode,
  applySetStatusesFromActiveModes,
  clearActiveVariableMode,
  clearAllActiveVariableModes,
  removeVariableCollection,
  removeVariableMode,
  setActiveVariableMode,
  updateVariableCollection,
  updateVariableMode,
} from './ops/modeOps';
import {
  allocateVariableIdentities,
  chooseVariableIdentity,
  getNameConflicts,
  getManualSetStatus,
  getSetStatus,
  getVariable,
  getVariableAtPath,
  getVariableLocation,
  getVariableLocationConflicts,
  getVariableLocationIndex,
  getVariableNameConflicts,
  getVariablePathIndex,
} from './queries';

export type {
  VariableActiveModeChange,
  VariableRecordChange,
  VariableStoreChange,
} from './storeChanges';
export type {
  VariableResolutionSnapshot,
  VariableResolutionSnapshotOptions,
} from './ResolutionCache';

export class VariableStore {
  private readonly ydoc: Y.Doc;
  private readonly ySets: Y.Map<Y.Map<unknown>>;
  private readonly yModes: Y.Map<Y.Map<unknown>>;
  private readonly yCollections: Y.Map<Y.Map<unknown>>;
  private readonly yActiveModes: Y.Map<string>;
  private readonly ySetStatuses: Y.Map<string>;
  private readonly origin: unknown;
  private readonly variableIdGenerator: () => string;
  private readonly onVariableStoreWork: VariableStoreOptions['onVariableStoreWork'];
  private readonly previewStore: VariablePreviewStore;
  private readonly unsubscribePreviews: () => void;

  private readonly setStates = new Map<string, VariableSetState>();
  private setSnapshots = emptyPersistentOrderedMap<string, MaterializedVariableSet>();
  private modeShadow = emptyPersistentOrderedMap<string, VariableMode>();
  private collectionShadow = emptyPersistentOrderedMap<string, VariableCollection>();
  private activeModesShadow = emptyPersistentOrderedMap<string, string>();
  private readonly ownershipIndex: NameOwnershipIndex;
  private readonly resolutionCache: ResolutionCache;

  private setOrderCache: readonly string[] | null = null;

  private baseFontSize = 16;
  private versionCounter = 0;
  private storeVersionCounter = 0;
  private notificationBatchDepth = 0;
  private pendingChange: MutableVariableStoreChange | null = null;

  private readonly listeners = new Set<Listener>();
  private readonly dependencyIndex = new VariableDependencyIndex();

  private readonly setsObserver: (events: Y.YEvent<Y.AbstractType<unknown>>[]) => void;
  private readonly modesObserver: (events: Y.YEvent<Y.AbstractType<unknown>>[]) => void;
  private readonly collectionsObserver: (events: Y.YEvent<Y.AbstractType<unknown>>[]) => void;
  private readonly activeModesObserver: (event: Y.YMapEvent<string>) => void;
  private readonly setStatusesObserver: (event: Y.YMapEvent<string>) => void;

  /** Facade context handed to every extracted op + observer. Built once below. */
  private readonly internals: VariableStoreInternals;

  constructor(
    ydoc: Y.Doc,
    ySets: Y.Map<Y.Map<unknown>>,
    yModes: Y.Map<Y.Map<unknown>>,
    yCollections: Y.Map<Y.Map<unknown>>,
    yActiveModes: Y.Map<string>,
    ySetStatuses: Y.Map<string>,
    origin: unknown,
    options: VariableStoreOptions = {},
  ) {
    this.ydoc = ydoc;
    this.ySets = ySets;
    this.yModes = yModes;
    this.yCollections = yCollections;
    this.yActiveModes = yActiveModes;
    this.ySetStatuses = ySetStatuses;
    this.origin = origin;
    this.variableIdGenerator = options.variableIdGenerator ?? createVariableId;
    this.onVariableStoreWork = options.onVariableStoreWork;
    this.previewStore = options.previewStore ?? new VariablePreviewStore();
    this.resolutionCache = new ResolutionCache(
      {
        getStoreVersion: () => this.storeVersionCounter,
        getSetOrder: () => this.getSetOrder(),
        getSetStatus: (setId) => this.getSetStatus(setId),
        getSetState: (setId) => this.setStates.get(setId),
        setIds: () => this.setStates.keys(),
        getVariableLocation: (variableId) => this.getVariableLocation(variableId),
        getVariableAtPath: (setId, path) => this.getVariableAtPath(setId, path),
        getActiveModes: () => this.activeModesShadow,
        forEachActiveMode: (cb) =>
          this.yActiveModes.forEach((modeId, collectionId) => cb(modeId, collectionId)),
        getMode: (modeId) => this.modeShadow.get(modeId),
        getCollection: (collectionId) => this.collectionShadow.get(collectionId),
      },
      this.previewStore,
    );

    this.ownershipIndex = new NameOwnershipIndex(options.onOwnershipIndexRebuild);
    const shadows = hydrateVariableStoreState({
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
      variableIdGenerator: this.variableIdGenerator,
      onVariableStoreWork: this.onVariableStoreWork,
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

  getPreviewStore(): VariablePreviewStore {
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

  getSets(): ReadonlyMap<string, MaterializedVariableSet> {
    return this.setSnapshots;
  }

  getSet(id: string): MaterializedVariableSet | undefined {
    return this.setSnapshots.get(id);
  }

  getSetOrder(): readonly string[] {
    if (!this.setOrderCache) {
      this.setOrderCache = Object.freeze(sortedEntriesBySysIndex(this.ySets).map(([id]) => id));
    }
    return this.setOrderCache;
  }

  addSet(set: VariableSet, options?: AddSetOptions): VariableSetCreateResult {
    return addSet(this.internals, set, options);
  }

  /** Apply a completely preflighted import graph in one non-branching Yjs transaction. */
  applyImportPlan(plan: VariableImportPlan): void {
    commitImportPlan(this.internals, plan, false);
  }

  /** Atomically replace every variable domain with a completely preflighted graph. */
  replaceWithImportPlan(plan: VariableImportPlan): void {
    commitImportPlan(this.internals, plan, true);
  }

  updateSet(id: string, partial: Partial<Omit<VariableSet, 'id'>>): VariableSetUpdateResult {
    return updateSet(this.internals, id, partial);
  }

  removeSet(id: string): void {
    removeSet(this.internals, id);
  }

  reorderSets(newOrder: readonly string[]): VariableSetReorderResult {
    return reorderSets(this.internals, newOrder);
  }

  getSetStatus(id: string): SetStatus {
    return getSetStatus(this.internals, id);
  }

  /** Persisted manual fallback, independent of active Theme selections. */
  getManualSetStatus(id: string): SetStatus {
    return getManualSetStatus(this.internals, id);
  }

  setSetStatus(id: string, status: SetStatus): void {
    setSetStatus(this.internals, id, status);
  }

  getTokenSetStatus(id: string): TokenSetStatus {
    const status = this.getSetStatus(id);
    return status === 'source' ? 'reference-only' : status;
  }

  setTokenSetStatus(id: string, status: TokenSetStatus): void {
    this.setSetStatus(id, status === 'reference-only' ? 'source' : status);
  }

  // --- Variables inside a set ---

  getVariableLocation(variableId: VariableId): VariableLocationResult {
    return getVariableLocation(this.internals, variableId);
  }

  getVariableLocationConflicts(): readonly Extract<
    VariableLocationResult,
    { readonly kind: 'VariableLocationConflict' }
  >[] {
    return getVariableLocationConflicts(this.internals);
  }

  getVariableAtPath(setId: string, path: string): VariablePathResult {
    return getVariableAtPath(this.internals, setId, path);
  }

  getVariableNameConflicts(): readonly Extract<
    VariablePathResult,
    { readonly kind: 'VariableNameConflict' }
  >[] {
    return getVariableNameConflicts(this.internals);
  }

  getNameConflicts(): readonly VariableNameConflictState[] {
    return getNameConflicts(this.internals);
  }

  getVariableLocationIndex(): ReadonlyMap<VariableId, readonly VariableLocation[]> {
    return getVariableLocationIndex(this.internals);
  }

  getVariablePathIndex(): ReadonlyMap<string, ReadonlyMap<string, readonly VariableId[]>> {
    return getVariablePathIndex(this.internals);
  }

  getVariable(variableId: VariableId): MaterializedVariable | undefined {
    return getVariable(this.internals, variableId);
  }

  setVariable(
    setId: string,
    variableId: VariableId,
    variable: VariableWriteRecord,
  ): VariableWriteResult {
    return setVariable(this.internals, setId, variableId, variable);
  }

  preflightVariableWrite(
    setId: string,
    variableId: VariableId,
    variable: VariableWriteRecord,
  ): VariableWriteResult {
    return preflightVariableWrite(this.internals, setId, variableId, variable);
  }

  removeVariable(variableId: VariableId): VariableRemoveResult {
    return removeVariable(this.internals, variableId);
  }

  removeVariablesBatch(inputs: readonly VariableBatchRemoveInput[]): VariableBatchRemoveResult {
    return removeVariablesBatch(this.internals, inputs);
  }

  /**
   * Minimal rename — moves the Y.Map entry to a new key. Consumer rewriting
   * (other variables' `{refs}` and node bindings) lives in pure engine
   * helpers and is invoked by higher-level store actions, not by this
   * method.
   */
  renameVariable(
    variableId: VariableId,
    expectedPath: string,
    newPath: string,
  ): VariableRenameResult {
    return renameVariable(this.internals, variableId, expectedPath, newPath);
  }

  /**
   * Atomically rename a complete set-local move plan. Every source and final
   * destination is validated against one current snapshot before the single
   * synchronous Yjs transaction begins, including destinations vacated by
   * another move in the same plan.
   */
  renameVariablesBatch(
    setId: string,
    moves: readonly VariableBatchRenameMove[],
  ): VariableBatchRenameResult {
    return renameVariablesBatch(this.internals, setId, moves);
  }

  preflightRenameVariablesBatch(
    setId: string,
    moves: readonly VariableBatchRenameMove[],
  ): VariableBatchRenameResult {
    return preflightRenameVariablesBatch(this.internals, setId, moves);
  }

  preflightVariableRename(
    variableId: VariableId,
    expectedPath: string,
    newPath: string,
  ): VariableRenameResult {
    return preflightVariableRename(this.internals, variableId, expectedPath, newPath);
  }

  moveVariable(input: VariableMoveInput): VariableMoveResult {
    return moveVariable(this.internals, input);
  }

  chooseVariableIdentity(variableId: VariableId, policy: VariableIdentityPolicy): VariableId {
    return chooseVariableIdentity(this.internals, variableId, policy);
  }

  allocateVariableIdentities(count: number): readonly VariableId[] {
    return allocateVariableIdentities(this.internals, count);
  }

  duplicateVariableAsNew(input: VariableDuplicateInput): VariableDuplicateResult {
    return duplicateVariableAsNew(this.internals, input);
  }

  duplicateVariablesBatch(
    inputs: readonly VariableBatchDuplicateInput[],
  ): VariableBatchDuplicateResult {
    return duplicateVariablesBatch(this.internals, inputs);
  }

  // --- Modes ---

  getVariableMode(id: string): VariableMode | undefined {
    return this.modeShadow.get(id);
  }

  getVariableModes(): ReadonlyMap<string, VariableMode> {
    return this.modeShadow;
  }

  addVariableMode(mode: VariableMode): VariableModeCreateResult {
    return addVariableMode(this.internals, mode);
  }

  updateVariableMode(
    id: string,
    partial: Partial<Omit<VariableMode, 'id'>>,
  ): VariableModeUpdateResult {
    return updateVariableMode(this.internals, id, partial);
  }

  removeVariableMode(id: string): void {
    removeVariableMode(this.internals, id);
  }

  // --- Collections ---

  getVariableCollection(id: string): VariableCollection | undefined {
    return this.collectionShadow.get(id);
  }

  getVariableCollections(): ReadonlyMap<string, VariableCollection> {
    return this.collectionShadow;
  }

  addVariableCollection(collection: VariableCollection): VariableCollectionCreateResult {
    return addVariableCollection(this.internals, collection);
  }

  updateVariableCollection(
    id: string,
    partial: Partial<Omit<VariableCollection, 'id'>>,
  ): VariableCollectionUpdateResult {
    return updateVariableCollection(this.internals, id, partial);
  }

  removeVariableCollection(id: string): void {
    removeVariableCollection(this.internals, id);
  }

  // --- Active modes (shared in Y.Doc) ---

  getActiveVariableModes(): ReadonlyMap<string, string> {
    return this.activeModesShadow;
  }

  setActiveVariableMode(collectionId: string, modeId: string): void {
    setActiveVariableMode(this.internals, collectionId, modeId);
  }

  clearActiveVariableMode(collectionId: string): void {
    clearActiveVariableMode(this.internals, collectionId);
  }

  clearAllActiveVariableModes(): void {
    clearAllActiveVariableModes(this.internals);
  }

  /**
   * Reapply `setStatuses` from the union of active modes' `selectedSets`.
   * Any set not covered by an active mode falls back to `disabled`.
   * Disabled-in-mode entries force disabled. Call inside a transaction.
   */
  applySetStatusesFromActiveModes(): void {
    applySetStatusesFromActiveModes(this.internals);
  }

  // --- Resolver views (delegated to ResolutionCache) ---

  getFlatContext(): ReadonlyMap<string, Variable> {
    return this.resolutionCache.getFlatContext();
  }

  getEnabledPaths(): ReadonlySet<string> {
    return this.resolutionCache.getEnabledPaths();
  }

  resolve(path: string): ResolutionResult<ResolvedValue> {
    return this.resolutionCache.resolve(path);
  }

  getResolutionContext(): VariableResolutionContext {
    return this.resolutionCache.getResolutionContext();
  }

  getResolutionSnapshot(
    options: VariableResolutionSnapshotOptions = {},
  ): VariableResolutionSnapshot {
    return this.resolutionCache.getResolutionSnapshot(options);
  }

  getAffectedVariablePaths(changedPaths: Iterable<string>): readonly string[] {
    return this.dependencyIndex.getAffectedPaths(changedPaths);
  }

  /**
   * Per-node context for variables resolution where the caller provides a map
   * of `collectionId → modeId` overrides that take precedence over the global
   * active modes. Used by propagation when a node (or an ancestor frame) has
   * a `variableModeOverrides` component scoping that subtree to specific modes.
   *
   * Not cached — call sites are expected to be per-node and infrequent; a
   * worker-level cache on `overrides` signature would be premature here.
   *
   * If `overrides` is empty, returns the same shape as `getFlatContext()` /
   * `getEnabledPaths()` would (use those directly for that case).
   */
  getContextWithOverrides(overrides: Record<string, string>): {
    flatContext: ReadonlyMap<string, Variable>;
    enabledPaths: ReadonlySet<string>;
  };
  getContextWithOverrides(
    overrides: Record<string, string>,
    excludePreviewOwner: VariablePreviewOwner | undefined,
  ): {
    flatContext: ReadonlyMap<string, Variable>;
    enabledPaths: ReadonlySet<string>;
  };
  getContextWithOverrides(
    overrides: Record<string, string>,
    excludePreviewOwner?: VariablePreviewOwner,
  ): {
    flatContext: ReadonlyMap<string, Variable>;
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

  private bumpAndNotify(input: VariableStoreChangeInput): void {
    this.enqueueChange(input, true);
  }

  private notifyPreviewChange(input: VariableStoreChangeInput): void {
    this.enqueueChange(input, false);
  }

  private enqueueChange(input: VariableStoreChangeInput, canonical: boolean): void {
    const pending = this.pendingChange ?? createMutableVariableStoreChange();
    pending.canonicalChanged ||= canonical;
    mergeVariableStoreChange(pending, input);
    if (this.notificationBatchDepth > 0) {
      this.pendingChange = pending;
      return;
    }
    this.emitChange(pending);
  }

  private emitChange(change: MutableVariableStoreChange): void {
    this.pendingChange = null;
    if (change.canonicalChanged) this.storeVersionCounter++;
    this.versionCounter++;
    const materialized = materializeVariableStoreChange(
      change,
      this.versionCounter,
      this.storeVersionCounter,
      (paths) => this.getAffectedVariablePaths(paths),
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
