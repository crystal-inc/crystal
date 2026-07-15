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
import { deepFreeze } from '@repo/shared';
import type {
  ResolvedValue,
  SetStatus,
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
  VariableNameConflictFailure,
  VariablePathResult,
  VariableRemoveResult,
  VariableRenameResult,
  VariableSet,
  VariableStoreOptions,
  VariableWriteRecord,
  VariableWriteResult,
} from './types';
import { VariableSetPreparationError } from './types';
import {
  compareCodeUnits,
  type InvalidVariableNameFailure,
  type NameConflictFailure,
  type VariableCollectionCreateResult,
  type VariableCollectionUpdateResult,
  type VariableModeCreateResult,
  type VariableModeUpdateResult,
  type VariableNameConflictState,
  type VariableSetCreateResult,
  type VariableSetUpdateResult,
} from './conflicts';
import {
  assertMatchingIdentityString,
  assertOptionalMatchingIdentityString,
  assertValidEntityName,
  assertValidIdentityString,
  VariableDataValidationError,
  validateName,
  validateVariablePath,
} from './validation';
import { resolveFromContext } from './resolution';
import type {
  ResolutionResult,
  VariableResolutionContext,
  VariableResolutionLookup,
} from './resolution';
import { transact } from '../crdt/transact';
import {
  COLLECTION_MODE_IDS,
  MODE_GROUP,
  MODE_SELECTED_SETS,
  SET_VARIABLES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_VERSION,
  VAR_DESCRIPTION,
  VAR_PATH,
  VAR_SCOPES,
  VAR_TYPE,
  VAR_VALUE,
} from './keys';
import { rebuildCollectionShadow, rebuildModeShadow } from './shadow';
import { indexAfter, sortedEntriesBySysIndex } from '../crdt/FractionalIndex';
import { deepClone } from '../utils/clone';
import { shallowEqual } from '../utils/equality';
import { allocateVariableIds, createVariableId } from './identity';
import {
  decodePersistedVariableRecord,
  preparePersistedVariableRecord,
  type PreparedPersistedVariableRecord,
} from './persistedVariable';
import {
  NameOwnershipIndex,
  type CollectionOwnershipChange,
  type ModeOwnershipChange,
  type SetOwnershipChange,
  type SetOwnershipSource,
} from './NameOwnershipIndex';
import { isSetStatus, prepareVariableCollection, prepareVariableMode } from './preparedEntities';
import {
  emptyPersistentOrderedMap,
  persistentOrderedMapFrom,
  PersistentOrderedMap,
  PersistentOrderedSet,
} from '../collections/PersistentOrderedMap';
import {
  VariablePreviewStore,
  type VariablePreviewOwner,
} from './preview/VariablePreviewStore';
import { VariableDependencyIndex } from './VariableDependencyIndex';

export interface VariableRecordChange {
  readonly kind: 'added' | 'changed' | 'removed';
  readonly variableId: VariableId;
  readonly previousSetId?: string;
  readonly previousPath?: string;
  readonly setId?: string;
  readonly path?: string;
}

export interface VariableActiveModeChange {
  readonly collectionId: string;
  readonly previousModeId?: string;
  readonly modeId?: string;
}

export interface VariableStoreChange {
  readonly version: number;
  readonly storeVersion: number;
  readonly variableChanges: readonly VariableRecordChange[];
  readonly changedPaths: readonly string[];
  readonly affectedPaths: readonly string[];
  readonly changedSetIds: readonly string[];
  readonly changedModeIds: readonly string[];
  readonly changedCollectionIds: readonly string[];
  readonly activeModeChanges: readonly VariableActiveModeChange[];
  readonly changedSetStatusIds: readonly string[];
  readonly previewVariableIds: readonly VariableId[];
  readonly previewOwners: readonly VariablePreviewOwner[];
  readonly origins: readonly unknown[];
  readonly baseFontSizeChanged: boolean;
  readonly resolutionContextChanged: boolean;
}

interface MutableVariableRecordChange {
  readonly variableId: VariableId;
  readonly hadPrevious: boolean;
  readonly previousSetId?: string;
  readonly previousPath?: string;
  hasCurrent: boolean;
  setId?: string;
  path?: string;
}

interface MutableActiveModeChange {
  readonly collectionId: string;
  readonly hadPrevious: boolean;
  readonly previousModeId?: string;
  hasCurrent: boolean;
  modeId?: string;
}

interface MutableVariableStoreChange {
  canonicalChanged: boolean;
  readonly variableChanges: Map<VariableId, MutableVariableRecordChange>;
  readonly changedPaths: Set<string>;
  readonly changedSetIds: Set<string>;
  readonly changedModeIds: Set<string>;
  readonly changedCollectionIds: Set<string>;
  readonly activeModeChanges: Map<string, MutableActiveModeChange>;
  readonly changedSetStatusIds: Set<string>;
  readonly previewVariableIds: Set<VariableId>;
  readonly previewOwners: Set<VariablePreviewOwner>;
  readonly origins: Set<unknown>;
  baseFontSizeChanged: boolean;
  resolutionContextChanged: boolean;
}

type VariableStoreChangeInput = Partial<
  Pick<
    MutableVariableStoreChange,
    'baseFontSizeChanged' | 'resolutionContextChanged'
  >
> & {
  readonly variableChanges?: Iterable<MutableVariableRecordChange>;
  readonly changedPaths?: Iterable<string>;
  readonly changedSetIds?: Iterable<string>;
  readonly changedModeIds?: Iterable<string>;
  readonly changedCollectionIds?: Iterable<string>;
  readonly activeModeChanges?: Iterable<MutableActiveModeChange>;
  readonly changedSetStatusIds?: Iterable<string>;
  readonly previewVariableIds?: Iterable<VariableId>;
  readonly previewOwners?: Iterable<VariablePreviewOwner>;
  readonly origins?: Iterable<unknown>;
};

type Listener = (change: VariableStoreChange) => void;

export interface VariableResolutionSnapshotOptions {
  readonly modeOverrides?: Readonly<Record<string, string>>;
  readonly excludePreviewOwner?: VariablePreviewOwner;
}

export interface VariableResolutionSnapshot {
  readonly flatContext: ReadonlyMap<string, Variable>;
  readonly enabledPaths: ReadonlySet<string>;
  readonly revision: {
    readonly storeVersion: number;
    readonly projectionRevision: number;
    readonly scope: 'global' | 'scoped';
    readonly effectiveModes: string;
  };
}

interface VariableSetState {
  readonly id: string;
  name: string;
  variables: PersistentOrderedMap<VariableId, MaterializedVariable>;
  snapshot: MaterializedVariableSet | null;
}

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

  private flatContext: PersistentOrderedMap<string, Variable> | null = null;
  private enabledPaths: PersistentOrderedSet<string> | null = null;
  private setOrderCache: readonly string[] | null = null;

  private baseFontSize = 16;
  private versionCounter = 0;
  private storeVersionCounter = 0;
  private notificationBatchDepth = 0;
  private pendingChange: MutableVariableStoreChange | null = null;

  private readonly listeners = new Set<Listener>();
  private readonly resolutionSnapshots = new Map<
    VariablePreviewOwner | null,
    Map<string, VariableResolutionSnapshot>
  >();
  private readonly dependencyIndex = new VariableDependencyIndex();

  private readonly setsObserver: (events: Y.YEvent<Y.AbstractType<unknown>>[]) => void;
  private readonly modesObserver: (events: Y.YEvent<Y.AbstractType<unknown>>[]) => void;
  private readonly collectionsObserver: (events: Y.YEvent<Y.AbstractType<unknown>>[]) => void;
  private readonly activeModesObserver: (event: Y.YMapEvent<string>) => void;
  private readonly setStatusesObserver: (event: Y.YMapEvent<string>) => void;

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
    this.unsubscribePreviews = this.previewStore.subscribe((change) => {
      this.invalidatePreviewCache(change.affectedOwners);
      for (const variableId of change.affectedVariableIds) {
        this.refreshDependencyEntries(variableId);
      }
      const changedPaths = change.affectedVariableIds.flatMap((variableId) => {
        const variable = this.getVariable(variableId);
        return variable?.path === undefined ? [] : [variable.path];
      });
      this.notifyPreviewChange({
        changedPaths,
        previewVariableIds: change.affectedVariableIds,
        previewOwners: change.affectedOwners,
      });
    });

    this.ySets.forEach((yMap, id) => {
      const state = rebuildSetState(yMap, id);
      this.setStates.set(id, state);
      this.setSnapshots = this.setSnapshots.withEntry(id, materializeVariableSet(state));
    });
    this.yModes.forEach((yMap, id) => {
      this.modeShadow = this.modeShadow.withEntry(id, rebuildModeShadow(yMap, id));
    });
    this.yCollections.forEach((yMap, id) => {
      this.collectionShadow = this.collectionShadow.withEntry(
        id,
        rebuildCollectionShadow(yMap, id),
      );
    });
    this.activeModesShadow = persistentOrderedMapFrom(this.yActiveModes);
    this.ownershipIndex = new NameOwnershipIndex(options.onOwnershipIndexRebuild);
    const setOwnershipSources = new Map<string, SetOwnershipSource>();
    for (const [setId, state] of this.setStates) {
      setOwnershipSources.set(setId, ownershipSource(state));
    }
    this.ownershipIndex.rebuildSetEntries(setOwnershipSources);
    this.ownershipIndex.rebuildModes(this.modeShadow);
    this.ownershipIndex.rebuildCollections(this.collectionShadow);
    this.dependencyIndex.rebuild(
      [...this.setStates.values()].flatMap((state) =>
        [...state.variables.values()].map((variable) =>
          this.previewStore.getEffective(variable),
        ),
      ),
    );

    this.setsObserver = (events) => this.onSetsChanged(events);
    this.modesObserver = (events) => this.onModesChanged(events);
    this.collectionsObserver = (events) => this.onCollectionsChanged(events);
    this.activeModesObserver = (event) => this.onActiveModesChanged(event);
    this.setStatusesObserver = (event) => this.onSetStatusesChanged(event);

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

  addSet(set: VariableSet): VariableSetCreateResult {
    return this.addSetRecord(set);
  }

  /** Apply a completely preflighted import graph in one non-branching Yjs transaction. */
  applyImportPlan(plan: VariableImportPlan): void {
    this.commitImportPlan(plan, false);
  }

  /** Atomically replace every variable domain with a completely preflighted graph. */
  replaceWithImportPlan(plan: VariableImportPlan): void {
    this.commitImportPlan(plan, true);
  }

  private commitImportPlan(plan: VariableImportPlan, replaceExisting: boolean): void {
    const preparedModes = plan.modes.map((mode) => prepareVariableMode(mode));
    const preparedCollections = plan.collections.map((collection) =>
      prepareVariableCollection(collection),
    );
    for (const set of plan.sets) {
      assertValidIdentityString(set.id, 'sets.id');
      for (const [rawVariableId, variable] of Object.entries(set.variables)) {
        assertValidIdentityString(rawVariableId, 'variable.recordId');
        assertMatchingIdentityString(variable.id, rawVariableId, 'variable.id');
        assertOptionalMatchingIdentityString(variable.setId, set.id, 'variable.setId');
      }
    }
    for (const [collectionId, modeId] of plan.activeModes) {
      assertValidIdentityString(collectionId, 'activeModes.collection');
      assertValidIdentityString(modeId, 'activeModes.mode');
    }
    for (const setId of plan.setStatuses.keys()) {
      assertValidIdentityString(setId, 'setStatuses.setId');
    }
    const setRecords: Array<readonly [string, Y.Map<unknown>]> = [];
    let previousSetIndex = replaceExisting ? null : this.lastSetIndex();
    for (const set of plan.sets) {
      if (!replaceExisting && this.ySets.has(set.id)) continue;
      const ySet = new Y.Map<unknown>();
      ySet.set(SYS_ID, set.id);
      ySet.set(SYS_NAME, set.name);
      ySet.set(SYS_VERSION, 1);
      const nextIndex = indexAfter(previousSetIndex);
      previousSetIndex = nextIndex;
      ySet.set(SYS_INDEX, nextIndex);
      const yVariables = new Y.Map<Y.Map<unknown>>();
      for (const [rawVariableId, variable] of Object.entries(set.variables)) {
        const variableId = rawVariableId as VariableId;
        if (variable.path === undefined) {
          throw new VariableSetPreparationError({
            reason: 'PreparedImportVariableInvalid',
            setId: set.id,
            variableId: rawVariableId,
          });
        }
        const prepared = preparePersistedVariableRecord(
          {
            ...variable,
            id: variableId,
            path: variable.path,
          },
          set.id,
        );
        yVariables.set(variableId, this.buildVariableYMap(prepared));
      }
      ySet.set(SET_VARIABLES, yVariables);
      setRecords.push([set.id, ySet]);
    }

    const modeRecords: Array<readonly [string, Y.Map<unknown>]> = [];
    for (const mode of preparedModes) {
      if (!replaceExisting && this.yModes.has(mode.id)) continue;
      const yMode = new Y.Map<unknown>();
      yMode.set(SYS_ID, mode.id);
      yMode.set(SYS_NAME, mode.name);
      yMode.set(SYS_VERSION, 1);
      yMode.set(MODE_GROUP, mode.group);
      yMode.set(MODE_SELECTED_SETS, deepClone(mode.selectedSets));
      modeRecords.push([mode.id, yMode]);
    }

    const collectionRecords: Array<readonly [string, Y.Map<unknown>]> = [];
    for (const collection of preparedCollections) {
      if (!replaceExisting && this.yCollections.has(collection.id)) continue;
      const yCollection = new Y.Map<unknown>();
      yCollection.set(SYS_ID, collection.id);
      yCollection.set(SYS_NAME, collection.name);
      yCollection.set(SYS_VERSION, 1);
      yCollection.set(COLLECTION_MODE_IDS, [...collection.modeIds]);
      collectionRecords.push([collection.id, yCollection]);
    }

    const baseFontSizeChanged = this.baseFontSize !== plan.baseFontSize;

    this.batchNotifications(() => {
      transact(this.ydoc, this.origin, () => {
        this.baseFontSize = plan.baseFontSize;
        if (replaceExisting) {
          this.ySets.clear();
          this.yModes.clear();
          this.yCollections.clear();
          this.yActiveModes.clear();
          this.ySetStatuses.clear();
        }
        for (const [id, ySet] of setRecords) this.ySets.set(id, ySet);
        for (const [id, yMode] of modeRecords) this.yModes.set(id, yMode);
        for (const [id, yCollection] of collectionRecords) this.yCollections.set(id, yCollection);
        syncStringMap(this.yActiveModes, plan.activeModes);
        this.writeSetStatuses(plan.setStatuses);
      });

      if (baseFontSizeChanged) {
        this.invalidateCache();
        this.bumpAndNotify({
          baseFontSizeChanged: true,
          resolutionContextChanged: true,
          origins: [this.origin],
        });
      }
    });
  }

  private addSetRecord(set: VariableSet): VariableSetCreateResult {
    assertValidIdentityString(set.id, 'sets.id');
    if (this.ySets.has(set.id)) return freezeResult({ ok: true, setId: set.id });
    const validName = invalidNameFailure(validateName(set.name));
    if (validName) return validName;
    const setConflict = this.findSetNameConflict(set.name, set.id);
    if (setConflict) return setConflict;
    const preparedVariables: Array<readonly [VariableId, PreparedPersistedVariableRecord]> = [];
    const idsByPath = new Map<string, VariableId[]>();
    for (const [variableId, variable] of Object.entries(set.variables)) {
      assertValidIdentityString(variableId, 'variable.recordId');
      assertMatchingIdentityString(variable.id, variableId, 'variable.id');
      assertOptionalMatchingIdentityString(variable.setId, set.id, 'variable.setId');
      const path = variable.path;
      if (typeof path !== 'string') {
        throw new VariableSetPreparationError({
          reason: 'VariablePathMissing',
          setId: set.id,
          variableId,
        });
      }
      const validPath = invalidNameFailure(validateVariablePath(path));
      if (validPath) return validPath;
      if (this.getVariableLocation(variable.id).kind !== 'Missing') {
        throw new VariableSetPreparationError({
          reason: 'IdentityAlreadyLive',
          setId: set.id,
          variableId,
        });
      }
      const pathIds = idsByPath.get(path) ?? [];
      pathIds.push(variable.id);
      idsByPath.set(path, pathIds);
      const prepared = preparePersistedVariableRecord(
        variable as Variable & {
          readonly id: VariableId;
          readonly path: string;
        },
        set.id,
      );
      preparedVariables.push([prepared.id, prepared]);
    }
    for (const variableIds of idsByPath.values()) {
      if (variableIds.length > 1) {
        return variableNameConflictFailure(variableIds);
      }
    }
    const yMap = new Y.Map<unknown>();
    yMap.set(SYS_ID, set.id);
    yMap.set(SYS_NAME, set.name);
    yMap.set(SYS_VERSION, 1);
    yMap.set(SYS_INDEX, indexAfter(this.lastSetIndex()));
    const yVars = new Y.Map<Y.Map<unknown>>();
    for (const [variableId, variable] of preparedVariables) {
      yVars.set(variableId, this.buildVariableYMap(variable));
    }
    yMap.set(SET_VARIABLES, yVars);
    transact(this.ydoc, this.origin, () => {
      this.ySets.set(set.id, yMap);
    });
    return freezeResult({ ok: true, setId: set.id });
  }

  updateSet(id: string, partial: Partial<Omit<VariableSet, 'id'>>): VariableSetUpdateResult {
    assertValidIdentityString(id, 'sets.id');
    const current = this.setStates.get(id);
    if (!current) return freezeResult({ ok: false, reason: 'Missing' });
    if (partial.name !== undefined) {
      const validName = invalidNameFailure(validateName(partial.name));
      if (validName) return validName;
      if (partial.name !== current.name) {
        const conflict = this.findSetNameConflict(partial.name, id);
        if (conflict) return conflict;
      }
    }
    transact(this.ydoc, this.origin, () => {
      const yMap = this.ySets.get(id);
      if (!yMap) return;
      if (partial.name !== undefined) yMap.set(SYS_NAME, partial.name);
    });
    return freezeResult({ ok: true, setId: id });
  }

  removeSet(id: string): void {
    assertValidIdentityString(id, 'sets.id');
    transact(this.ydoc, this.origin, () => {
      this.ySets.delete(id);
      this.ySetStatuses.delete(id);
    });
  }

  reorderSets(newOrder: readonly string[]): void {
    for (const id of newOrder) assertValidIdentityString(id, 'sets.order');
    transact(this.ydoc, this.origin, () => {
      let prev: string | null = null;
      for (const id of newOrder) {
        const yMap = this.ySets.get(id);
        if (!yMap) continue;
        const next = indexAfter(prev);
        yMap.set(SYS_INDEX, next);
        prev = next;
      }
    });
  }

  getSetStatus(id: string): SetStatus {
    const status = this.ySetStatuses.get(id);
    if (status === undefined) return 'enabled';
    if (!isSetStatus(status)) {
      throw new VariableDataValidationError({
        reason: 'InvalidRelation',
        field: 'setStatuses.status',
        value: String(status),
      });
    }
    return status;
  }

  setSetStatus(id: string, status: SetStatus): void {
    assertValidIdentityString(id, 'setStatuses.setId');
    if (!isSetStatus(status)) {
      throw new VariableDataValidationError({
        reason: 'InvalidRelation',
        field: 'setStatuses.status',
        value: String(status),
      });
    }
    if (!this.ySets.has(id)) return;
    // Manual override: capture the current per-set statuses, clear active
    // mode selections (since we no longer derive statuses from a mode), and
    // write statuses back with the override applied.
    transact(this.ydoc, this.origin, () => {
      const statuses = new Map<string, SetStatus>();
      for (const sid of this.setStates.keys()) {
        statuses.set(sid, this.getSetStatus(sid));
      }
      statuses.set(id, status);
      this.yActiveModes.clear();
      this.writeSetStatuses(statuses);
    });
  }

  // --- Variables inside a set ---

  getVariableLocation(variableId: VariableId): VariableLocationResult {
    const locations = this.ownershipIndex.getLocations(variableId);
    if (locations.length === 0) return Object.freeze({ kind: 'Missing', variableId });
    if (locations.length === 1) {
      return Object.freeze({
        kind: 'Found',
        variableId,
        location: locations[0]!,
      });
    }
    return Object.freeze({
      kind: 'VariableLocationConflict',
      variableId,
      locations,
    });
  }

  getVariableLocationConflicts(): readonly Extract<
    VariableLocationResult,
    { readonly kind: 'VariableLocationConflict' }
  >[] {
    const conflicts: Extract<
      VariableLocationResult,
      { readonly kind: 'VariableLocationConflict' }
    >[] = [];
    for (const variableId of [...this.ownershipIndex.variableIds()].sort(compareCodeUnits)) {
      const result = this.getVariableLocation(variableId);
      if (result.kind === 'VariableLocationConflict') conflicts.push(result);
    }
    return Object.freeze(conflicts);
  }

  getVariableAtPath(setId: string, path: string): VariablePathResult {
    const variableIds = this.ownershipIndex.getPathOwners(setId, path);
    if (variableIds.length === 0) return Object.freeze({ kind: 'Missing', setId, path });
    if (variableIds.length === 1) {
      const variableId = variableIds[0];
      if (variableId) return Object.freeze({ kind: 'Found', setId, path, variableId });
    }
    return Object.freeze({
      kind: 'VariableNameConflict',
      setId,
      path,
      conflictingIds: variableIds,
    });
  }

  getVariableNameConflicts(): readonly Extract<
    VariablePathResult,
    { readonly kind: 'VariableNameConflict' }
  >[] {
    const conflicts: Extract<VariablePathResult, { readonly kind: 'VariableNameConflict' }>[] = [];
    for (const setId of [...this.ownershipIndex.getPathIndex().keys()].sort(compareCodeUnits)) {
      const paths = this.ownershipIndex.getPathIndex().get(setId);
      if (!paths) continue;
      for (const path of [...paths.keys()].sort(compareCodeUnits)) {
        const result = this.getVariableAtPath(setId, path);
        if (result.kind === 'VariableNameConflict') conflicts.push(result);
      }
    }
    return Object.freeze(conflicts);
  }

  getNameConflicts(): readonly VariableNameConflictState[] {
    return this.ownershipIndex.getConflicts();
  }

  getVariableLocationIndex(): ReadonlyMap<VariableId, readonly VariableLocation[]> {
    return this.ownershipIndex.getLocationIndex();
  }

  getVariablePathIndex(): ReadonlyMap<string, ReadonlyMap<string, readonly VariableId[]>> {
    return this.ownershipIndex.getPathIndex();
  }

  getVariable(variableId: VariableId): MaterializedVariable | undefined {
    const location = this.getVariableLocation(variableId);
    if (location.kind !== 'Found') return undefined;
    return this.setStates.get(location.location.setId)?.variables.get(variableId);
  }

  setVariable(
    setId: string,
    variableId: VariableId,
    variable: VariableWriteRecord,
  ): VariableWriteResult {
    assertValidIdentityString(setId, 'sets.id');
    assertValidIdentityString(variableId, 'variable.id');
    assertOptionalMatchingIdentityString(variable.id, variableId, 'variable.id');
    assertOptionalMatchingIdentityString(variable.setId, setId, 'variable.setId');
    const validPath = invalidNameFailure(validateVariablePath(variable.path));
    if (validPath) return validPath;
    const prepared = preparePersistedVariableRecord({ ...variable, id: variableId }, setId);
    const preflight = this.preflightPreparedVariableWrite(setId, variableId, prepared);
    if (!preflight.ok) return preflight;
    const ySet = this.ySets.get(setId);
    const currentVariables = ySet?.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
    const existing = currentVariables?.get(variableId);
    const replacement = existing ? undefined : this.buildVariableYMap(prepared);
    transact(this.ydoc, this.origin, () => {
      if (!ySet) return;
      let yVars = currentVariables;
      if (!yVars) {
        yVars = new Y.Map<Y.Map<unknown>>();
        ySet.set(SET_VARIABLES, yVars);
      }
      if (existing) {
        patchVariableFields(existing, prepared);
      } else {
        yVars.set(variableId, replacement!);
      }
    });
    return freezeResult({ ok: true });
  }

  preflightVariableWrite(
    setId: string,
    variableId: VariableId,
    variable: VariableWriteRecord,
  ): VariableWriteResult {
    assertValidIdentityString(setId, 'sets.id');
    assertValidIdentityString(variableId, 'variable.id');
    assertOptionalMatchingIdentityString(variable.id, variableId, 'variable.id');
    assertOptionalMatchingIdentityString(variable.setId, setId, 'variable.setId');
    const validPath = invalidNameFailure(validateVariablePath(variable.path));
    if (validPath) return validPath;
    const prepared = preparePersistedVariableRecord({ ...variable, id: variableId }, setId);
    return this.preflightPreparedVariableWrite(setId, variableId, prepared);
  }

  private preflightPreparedVariableWrite(
    setId: string,
    variableId: VariableId,
    variable: PreparedPersistedVariableRecord,
  ):
    | { readonly ok: true }
    | VariableNameConflictFailure
    | InvalidVariableNameFailure
    | {
        readonly ok: false;
        readonly reason: 'VariableLocationConflict' | 'StaleSource' | 'DestinationMissing';
      } {
    const validPath = invalidNameFailure(validateVariablePath(variable.path));
    if (validPath) return validPath;
    const located = this.getVariableLocation(variableId);
    if (located.kind === 'VariableLocationConflict') {
      return freezeResult({ ok: false, reason: 'VariableLocationConflict' });
    }
    if (
      located.kind === 'Found' &&
      (located.location.setId !== setId || located.location.path !== variable.path)
    ) {
      return freezeResult({ ok: false, reason: 'StaleSource' });
    }
    if (!this.ySets.has(setId)) return freezeResult({ ok: false, reason: 'DestinationMissing' });
    const path = this.getVariableAtPath(setId, variable.path);
    if (path.kind === 'VariableNameConflict') {
      if (located.kind !== 'Found' || !path.conflictingIds.includes(variableId)) {
        return variableNameConflictFailure(path.conflictingIds);
      }
    }
    if (path.kind === 'Found' && path.variableId !== variableId) {
      return variableNameConflictFailure([path.variableId]);
    }
    return freezeResult({ ok: true });
  }

  removeVariable(variableId: VariableId): VariableRemoveResult {
    assertValidIdentityString(variableId, 'variable.id');
    const location = this.getVariableLocation(variableId);
    if (location.kind !== 'Found') return location;
    transact(this.ydoc, this.origin, () => {
      const ySet = this.ySets.get(location.location.setId);
      const yVars = ySet?.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
      yVars?.delete(variableId);
    });
    return location;
  }

  removeVariablesBatch(inputs: readonly VariableBatchRemoveInput[]): VariableBatchRemoveResult {
    const seen = new Set<VariableId>();
    const plan: Array<{
      readonly input: VariableBatchRemoveInput;
      readonly variables: Y.Map<Y.Map<unknown>>;
    }> = [];
    for (const input of inputs) {
      assertValidIdentityString(input.variableId, 'variable.id');
      assertValidIdentityString(input.expectedLocation.setId, 'sets.id');
      if (seen.has(input.variableId))
        return freezeResult({ ok: false, reason: 'DuplicateVariable' });
      seen.add(input.variableId);
      const located = this.getVariableLocation(input.variableId);
      if (located.kind === 'Missing') return freezeResult({ ok: false, reason: 'Missing' });
      if (located.kind === 'VariableLocationConflict') {
        return freezeResult({ ok: false, reason: 'VariableLocationConflict' });
      }
      if (!sameLocation(located.location, input.expectedLocation)) {
        return freezeResult({ ok: false, reason: 'StaleSource' });
      }
      const variables = this.getVariableYMap(located.location.setId);
      if (!variables?.has(input.variableId))
        return freezeResult({ ok: false, reason: 'StaleSource' });
      plan.push({
        input: deepFreeze(structuredClone(input)),
        variables,
      });
    }
    transact(this.ydoc, this.origin, () => {
      for (const item of plan) item.variables.delete(item.input.variableId);
    });
    return deepFreeze({
      ok: true,
      removed: plan.map(({ input }) => input),
    });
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
    assertValidIdentityString(variableId, 'variable.id');
    const preflight = this.preflightVariableRename(variableId, expectedPath, newPath);
    if (!preflight.ok) return preflight;
    const location = this.getVariableLocation(variableId);
    if (location.kind !== 'Found') return freezeResult({ ok: false, reason: 'StaleSource' });
    transact(this.ydoc, this.origin, () => {
      const ySet = this.ySets.get(location.location.setId);
      const yVars = ySet?.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
      if (!yVars) return;
      yVars.get(variableId)?.set(VAR_PATH, newPath);
    });
    return freezeResult({ ok: true });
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
    return this.renameVariablesBatchInternal(setId, moves, true);
  }

  preflightRenameVariablesBatch(
    setId: string,
    moves: readonly VariableBatchRenameMove[],
  ): VariableBatchRenameResult {
    return this.renameVariablesBatchInternal(setId, moves, false);
  }

  private renameVariablesBatchInternal(
    setId: string,
    moves: readonly VariableBatchRenameMove[],
    apply: boolean,
  ): VariableBatchRenameResult {
    assertValidIdentityString(setId, 'sets.id');
    for (const move of moves) assertValidIdentityString(move.variableId, 'variable.id');
    if (moves.length === 0) return freezeResult({ ok: true });
    const yVariables = this.getVariableYMap(setId);
    if (!yVariables) return freezeResult({ ok: false, reason: 'DestinationMissing' });
    const sortedMoves = [...moves].sort((a, b) => compareCodeUnits(a.variableId, b.variableId));
    const byId = new Map<VariableId, (typeof sortedMoves)[number]>();
    const byDestination = new Map<string, VariableId>();
    const records: Array<{
      readonly record: Y.Map<unknown>;
      readonly newPath: string;
    }> = [];

    for (const move of sortedMoves) {
      if (byId.has(move.variableId))
        return freezeResult({ ok: false, reason: 'DuplicateVariable' });
      const validPath = invalidNameFailure(validateVariablePath(move.newPath));
      if (validPath) return validPath;
      byId.set(move.variableId, move);
      const priorDestination = byDestination.get(move.newPath);
      if (priorDestination && priorDestination !== move.variableId) {
        return variableNameConflictFailure(
          [priorDestination, move.variableId].sort(compareCodeUnits),
        );
      }
      byDestination.set(move.newPath, move.variableId);
    }

    for (const move of sortedMoves) {
      const location = this.getVariableLocation(move.variableId);
      if (location.kind === 'Missing') return freezeResult({ ok: false, reason: 'Missing' });
      if (location.kind === 'VariableLocationConflict') {
        return freezeResult({ ok: false, reason: 'VariableLocationConflict' });
      }
      if (location.location.setId !== setId || location.location.path !== move.expectedPath) {
        return freezeResult({ ok: false, reason: 'StaleSource' });
      }
      const destination = this.getVariableAtPath(setId, move.newPath);
      if (destination.kind === 'VariableNameConflict') {
        const allOccupantsMoveAway = destination.conflictingIds.every((occupantId) => {
          if (occupantId === move.variableId) return true;
          const occupantMove = byId.get(occupantId);
          return (
            occupantMove?.expectedPath === move.newPath &&
            occupantMove.newPath !== occupantMove.expectedPath
          );
        });
        if (!allOccupantsMoveAway) {
          return variableNameConflictFailure(destination.conflictingIds);
        }
      }
      if (destination.kind === 'Found' && destination.variableId !== move.variableId) {
        const occupantMove = byId.get(destination.variableId);
        if (
          !occupantMove ||
          occupantMove.expectedPath !== move.newPath ||
          occupantMove.newPath === occupantMove.expectedPath
        ) {
          return variableNameConflictFailure([destination.variableId]);
        }
      }
      const record = yVariables.get(move.variableId);
      if (!record) return freezeResult({ ok: false, reason: 'StaleSource' });
      records.push({ record, newPath: move.newPath });
    }

    if (apply) {
      transact(this.ydoc, this.origin, () => {
        for (const { record, newPath } of records) record.set(VAR_PATH, newPath);
      });
    }
    return freezeResult({ ok: true });
  }

  preflightVariableRename(
    variableId: VariableId,
    expectedPath: string,
    newPath: string,
  ): VariableRenameResult {
    assertValidIdentityString(variableId, 'variable.id');
    const validPath = invalidNameFailure(validateVariablePath(newPath));
    if (validPath) return validPath;
    const location = this.getVariableLocation(variableId);
    if (location.kind === 'Missing') return freezeResult({ ok: false, reason: 'Missing' });
    if (location.kind === 'VariableLocationConflict') {
      return freezeResult({ ok: false, reason: 'VariableLocationConflict' });
    }
    if (location.location.path !== expectedPath)
      return freezeResult({ ok: false, reason: 'StaleSource' });
    if (expectedPath === newPath) return freezeResult({ ok: true });
    const destinationPath = this.getVariableAtPath(location.location.setId, newPath);
    if (destinationPath.kind === 'VariableNameConflict') {
      return variableNameConflictFailure(destinationPath.conflictingIds);
    }
    if (destinationPath.kind === 'Found' && destinationPath.variableId !== variableId) {
      return variableNameConflictFailure([destinationPath.variableId]);
    }
    return freezeResult({ ok: true });
  }

  moveVariable(input: VariableMoveInput): VariableMoveResult {
    assertValidIdentityString(input.variableId, 'variable.id');
    assertValidIdentityString(input.expectedSource.setId, 'sets.id');
    assertValidIdentityString(input.destination.setId, 'sets.id');
    const located = this.getVariableLocation(input.variableId);
    if (located.kind === 'Missing') return freezeResult({ ok: false, reason: 'Missing' });
    if (located.kind === 'VariableLocationConflict') {
      return freezeResult({ ok: false, reason: 'VariableLocationConflict' });
    }
    const validPath = invalidNameFailure(validateVariablePath(input.destination.path));
    if (validPath) return validPath;
    if (!sameLocation(located.location, input.expectedSource)) {
      return freezeResult({ ok: false, reason: 'StaleSource' });
    }
    const sourceVariables = this.getVariableYMap(located.location.setId);
    const destinationVariables = this.getVariableYMap(input.destination.setId);
    if (!sourceVariables?.has(input.variableId))
      return freezeResult({ ok: false, reason: 'StaleSource' });
    if (!destinationVariables) return freezeResult({ ok: false, reason: 'DestinationMissing' });
    const destinationPath = this.getVariableAtPath(input.destination.setId, input.destination.path);
    if (destinationPath.kind === 'VariableNameConflict') {
      return variableNameConflictFailure(destinationPath.conflictingIds);
    }
    if (destinationPath.kind === 'Found' && destinationPath.variableId !== input.variableId) {
      return variableNameConflictFailure([destinationPath.variableId]);
    }

    const sourceRecord = sourceVariables.get(input.variableId)!;
    const decoded = decodePersistedVariableRecord(sourceRecord, {
      setId: located.location.setId,
      variableId: input.variableId,
    });
    const prepared = preparePersistedVariableRecord(
      {
        ...decoded,
        id: input.variableId,
        path: input.destination.path,
        name: input.destination.path,
      },
      input.destination.setId,
    );
    const replacement = this.buildVariableYMap(prepared);
    transact(this.ydoc, this.origin, () => {
      sourceVariables.delete(input.variableId);
      destinationVariables.set(input.variableId, replacement);
    });
    return freezeResult({ ok: true, location: { ...input.destination } });
  }

  chooseVariableIdentity(variableId: VariableId, policy: VariableIdentityPolicy): VariableId {
    return policy === 'preserve' ? variableId : this.allocateVariableIdentities(1)[0]!;
  }

  allocateVariableIdentities(count: number): readonly VariableId[] {
    return allocateVariableIds(count, this.ownershipIndex.variableIds(), this.variableIdGenerator);
  }

  duplicateVariableAsNew(input: VariableDuplicateInput): VariableDuplicateResult {
    assertValidIdentityString(input.variableId, 'variable.id');
    assertValidIdentityString(input.destination.setId, 'sets.id');
    const located = this.getVariableLocation(input.variableId);
    if (located.kind === 'Missing') return freezeResult({ ok: false, reason: 'Missing' });
    if (located.kind === 'VariableLocationConflict') {
      return freezeResult({ ok: false, reason: 'VariableLocationConflict' });
    }
    const validPath = invalidNameFailure(validateVariablePath(input.destination.path));
    if (validPath) return validPath;
    const source = this.getVariableYMap(located.location.setId)?.get(input.variableId);
    const destination = this.getVariableYMap(input.destination.setId);
    if (!source || !destination) return freezeResult({ ok: false, reason: 'DestinationMissing' });
    const destinationPath = this.getVariableAtPath(input.destination.setId, input.destination.path);
    if (destinationPath.kind === 'VariableNameConflict') {
      return variableNameConflictFailure(destinationPath.conflictingIds);
    }
    if (destinationPath.kind === 'Found') {
      return variableNameConflictFailure([destinationPath.variableId]);
    }
    const decoded = decodePersistedVariableRecord(source, {
      setId: located.location.setId,
      variableId: input.variableId,
    });
    const variableId = this.allocateVariableIdentities(1)[0]!;
    const prepared = preparePersistedVariableRecord(
      {
        ...decoded,
        id: variableId,
        path: input.destination.path,
        name: input.destination.path,
      },
      input.destination.setId,
    );
    const replacement = this.buildVariableYMap(prepared);
    transact(this.ydoc, this.origin, () => destination.set(variableId, replacement));
    return freezeResult({ ok: true, variableId });
  }

  duplicateVariablesBatch(
    inputs: readonly VariableBatchDuplicateInput[],
  ): VariableBatchDuplicateResult {
    if (inputs.length === 0) return freezeResult({ ok: true, duplicates: [] });
    const sortedInputs = [...inputs].sort(
      (left, right) =>
        compareCodeUnits(left.variableId, right.variableId) ||
        compareCodeUnits(left.destination.setId, right.destination.setId) ||
        compareCodeUnits(left.destination.path, right.destination.path),
    );
    const seenSources = new Set<VariableId>();
    const plannedDestinations = new Map<string, VariableId>();
    const preparedInputs: Array<{
      readonly input: VariableBatchDuplicateInput;
      readonly sourceSetId: string;
      readonly source: Y.Map<unknown>;
      readonly destination: Y.Map<Y.Map<unknown>>;
    }> = [];
    const plan: Array<{
      readonly sourceVariableId: VariableId;
      readonly variableId: VariableId;
      readonly location: VariableLocation;
      readonly destination: Y.Map<Y.Map<unknown>>;
      readonly replacement: Y.Map<unknown>;
    }> = [];

    for (const input of sortedInputs) {
      assertValidIdentityString(input.variableId, 'variable.id');
      assertValidIdentityString(input.destination.setId, 'sets.id');
      if (seenSources.has(input.variableId))
        return freezeResult({ ok: false, reason: 'DuplicateVariable' });
      seenSources.add(input.variableId);
      const validPath = invalidNameFailure(validateVariablePath(input.destination.path));
      if (validPath) return validPath;
      const located = this.getVariableLocation(input.variableId);
      if (located.kind === 'Missing') return freezeResult({ ok: false, reason: 'Missing' });
      if (located.kind === 'VariableLocationConflict') {
        return freezeResult({ ok: false, reason: 'VariableLocationConflict' });
      }
      const source = this.getVariableYMap(located.location.setId)?.get(input.variableId);
      const destination = this.getVariableYMap(input.destination.setId);
      if (!source || !destination) return freezeResult({ ok: false, reason: 'DestinationMissing' });
      const occupied = this.getVariableAtPath(input.destination.setId, input.destination.path);
      if (occupied.kind === 'VariableNameConflict') {
        return variableNameConflictFailure(occupied.conflictingIds);
      }
      if (occupied.kind === 'Found') return variableNameConflictFailure([occupied.variableId]);

      const destinationKey = framedLocation(input.destination);
      const priorVariableId = plannedDestinations.get(destinationKey);
      if (priorVariableId) {
        return variableNameConflictFailure([priorVariableId, input.variableId]);
      }
      plannedDestinations.set(destinationKey, input.variableId);
      preparedInputs.push({
        input,
        sourceSetId: located.location.setId,
        source,
        destination,
      });
    }

    const allocatedIds = this.allocateVariableIdentities(preparedInputs.length);
    for (let index = 0; index < preparedInputs.length; index += 1) {
      const preparedInput = preparedInputs[index]!;
      const { input, sourceSetId, source, destination } = preparedInput;
      const variableId = allocatedIds[index]!;
      const decoded = decodePersistedVariableRecord(source, {
        setId: sourceSetId,
        variableId: input.variableId,
      });
      const prepared = preparePersistedVariableRecord(
        {
          ...decoded,
          id: variableId,
          path: input.destination.path,
          name: input.destination.path,
        },
        input.destination.setId,
      );
      const replacement = this.buildVariableYMap(prepared);
      plan.push({
        sourceVariableId: input.variableId,
        variableId,
        location: { ...input.destination },
        destination,
        replacement,
      });
    }

    transact(this.ydoc, this.origin, () => {
      for (const item of plan) item.destination.set(item.variableId, item.replacement);
    });
    return deepFreeze({
      ok: true,
      duplicates: plan.map(({ sourceVariableId, variableId, location }) => ({
        sourceVariableId,
        variableId,
        location,
      })),
    });
  }

  // --- Modes ---

  getVariableMode(id: string): VariableMode | undefined {
    return this.modeShadow.get(id);
  }

  getVariableModes(): ReadonlyMap<string, VariableMode> {
    return this.modeShadow;
  }

  addVariableMode(mode: VariableMode): VariableModeCreateResult {
    return this.addVariableModeRecord(mode);
  }

  private addVariableModeRecord(mode: VariableMode): VariableModeCreateResult {
    const preparedMode = prepareVariableMode(mode);
    if (this.yModes.has(preparedMode.id))
      return freezeResult({ ok: true, modeId: preparedMode.id });
    const validName = invalidNameFailure(validateName(preparedMode.name));
    if (validName) return validName;
    const validGroup = invalidNameFailure(validateName(preparedMode.group));
    if (validGroup) return validGroup;
    const conflict = this.findModeNameConflict(
      preparedMode.group,
      preparedMode.name,
      preparedMode.id,
    );
    if (conflict) return conflict;
    transact(this.ydoc, this.origin, () => {
      const yMap = new Y.Map<unknown>();
      yMap.set(SYS_ID, preparedMode.id);
      yMap.set(SYS_NAME, preparedMode.name);
      yMap.set(SYS_VERSION, 1);
      yMap.set(MODE_GROUP, preparedMode.group);
      yMap.set(MODE_SELECTED_SETS, deepClone(preparedMode.selectedSets));
      this.yModes.set(preparedMode.id, yMap);
    });
    return freezeResult({ ok: true, modeId: preparedMode.id });
  }

  updateVariableMode(
    id: string,
    partial: Partial<Omit<VariableMode, 'id'>>,
  ): VariableModeUpdateResult {
    assertValidIdentityString(id, 'modes.id');
    const current = this.modeShadow.get(id);
    if (!current) return freezeResult({ ok: false, reason: 'Missing' });
    const preparedMode = prepareVariableMode({ ...current, ...partial, id });
    const nextName = preparedMode.name;
    const nextGroup = preparedMode.group;
    if (nextName !== current.name || nextGroup !== current.group) {
      const validName = invalidNameFailure(validateName(nextName));
      if (validName) return validName;
      const validGroup = invalidNameFailure(validateName(nextGroup));
      if (validGroup) return validGroup;
      const conflict = this.findModeNameConflict(nextGroup, nextName, id);
      if (conflict) return conflict;
    }
    transact(this.ydoc, this.origin, () => {
      const yMap = this.yModes.get(id);
      if (!yMap) return;
      if (partial.name !== undefined) yMap.set(SYS_NAME, partial.name);
      if (partial.group !== undefined) yMap.set(MODE_GROUP, partial.group);
      if (partial.selectedSets !== undefined) {
        yMap.set(MODE_SELECTED_SETS, deepClone(preparedMode.selectedSets));
      }
    });
    return freezeResult({ ok: true, modeId: id });
  }

  removeVariableMode(id: string): void {
    assertValidIdentityString(id, 'modes.id');
    transact(this.ydoc, this.origin, () => {
      this.yModes.delete(id);
    });
  }

  // --- Collections ---

  getVariableCollection(id: string): VariableCollection | undefined {
    return this.collectionShadow.get(id);
  }

  getVariableCollections(): ReadonlyMap<string, VariableCollection> {
    return this.collectionShadow;
  }

  addVariableCollection(collection: VariableCollection): VariableCollectionCreateResult {
    return this.addVariableCollectionRecord(collection);
  }

  private addVariableCollectionRecord(
    collection: VariableCollection,
  ): VariableCollectionCreateResult {
    const preparedCollection = prepareVariableCollection(collection);
    if (this.yCollections.has(preparedCollection.id)) {
      return freezeResult({ ok: true, collectionId: preparedCollection.id });
    }
    const validName = invalidNameFailure(validateName(preparedCollection.name));
    if (validName) return validName;
    const conflict = this.findCollectionNameConflict(
      preparedCollection.name,
      preparedCollection.id,
    );
    if (conflict) return conflict;
    transact(this.ydoc, this.origin, () => {
      const yMap = new Y.Map<unknown>();
      yMap.set(SYS_ID, preparedCollection.id);
      yMap.set(SYS_NAME, preparedCollection.name);
      yMap.set(SYS_VERSION, 1);
      yMap.set(COLLECTION_MODE_IDS, [...preparedCollection.modeIds]);
      this.yCollections.set(preparedCollection.id, yMap);
    });
    return freezeResult({ ok: true, collectionId: preparedCollection.id });
  }

  updateVariableCollection(
    id: string,
    partial: Partial<Omit<VariableCollection, 'id'>>,
  ): VariableCollectionUpdateResult {
    assertValidIdentityString(id, 'collections.id');
    const current = this.collectionShadow.get(id);
    if (!current) return freezeResult({ ok: false, reason: 'Missing' });
    const preparedCollection = prepareVariableCollection({
      ...current,
      ...partial,
      id,
    });
    if (partial.name !== undefined) {
      const validName = invalidNameFailure(validateName(partial.name));
      if (validName) return validName;
      if (partial.name !== current.name) {
        const conflict = this.findCollectionNameConflict(partial.name, id);
        if (conflict) return conflict;
      }
    }
    transact(this.ydoc, this.origin, () => {
      const yMap = this.yCollections.get(id);
      if (!yMap) return;
      if (partial.name !== undefined) yMap.set(SYS_NAME, partial.name);
      if (partial.modeIds !== undefined) {
        yMap.set(COLLECTION_MODE_IDS, [...preparedCollection.modeIds]);
      }
    });
    return freezeResult({ ok: true, collectionId: id });
  }

  removeVariableCollection(id: string): void {
    assertValidIdentityString(id, 'collections.id');
    transact(this.ydoc, this.origin, () => {
      this.yCollections.delete(id);
      this.yActiveModes.delete(id);
    });
  }

  // --- Active modes (shared in Y.Doc) ---

  getActiveVariableModes(): ReadonlyMap<string, string> {
    return this.activeModesShadow;
  }

  setActiveVariableMode(collectionId: string, modeId: string): void {
    assertValidIdentityString(collectionId, 'activeModes.collection');
    assertValidIdentityString(modeId, 'activeModes.mode');
    const collection = this.collectionShadow.get(collectionId);
    if (!collection || !this.modeShadow.has(modeId) || !collection.modeIds.includes(modeId)) {
      throw new VariableDataValidationError({
        reason: 'InvalidRelation',
        field: 'activeModes',
        value: `${collectionId}/${modeId}`,
      });
    }
    transact(this.ydoc, this.origin, () => {
      this.yActiveModes.set(collectionId, modeId);
      this.applySetStatusesFromActiveModes();
    });
  }

  clearActiveVariableMode(collectionId: string): void {
    assertValidIdentityString(collectionId, 'activeModes.collection');
    transact(this.ydoc, this.origin, () => {
      this.yActiveModes.delete(collectionId);
      this.applySetStatusesFromActiveModes();
    });
  }

  clearAllActiveVariableModes(): void {
    transact(this.ydoc, this.origin, () => {
      this.yActiveModes.clear();
      this.applySetStatusesFromActiveModes();
    });
  }

  /**
   * Reapply `setStatuses` from the union of active modes' `selectedSets`.
   * Any set not covered by an active mode falls back to `disabled`.
   * Disabled-in-mode entries force disabled. Call inside a transaction.
   */
  applySetStatusesFromActiveModes(): void {
    const next = new Map<string, SetStatus>();
    for (const id of this.setStates.keys()) next.set(id, 'disabled');
    this.yActiveModes.forEach((modeId) => {
      const mode = this.modeShadow.get(modeId);
      if (!mode) return;
      for (const cfg of mode.selectedSets) next.set(cfg.setId, cfg.status);
    });
    this.writeSetStatuses(next);
  }

  // --- Resolver views ---

  getFlatContext(): ReadonlyMap<string, Variable> {
    if (!this.flatContext) this.rebuildCaches();
    return this.flatContext!;
  }

  getEnabledPaths(): ReadonlySet<string> {
    if (!this.enabledPaths) this.rebuildCaches();
    return this.enabledPaths!;
  }

  resolve(path: string): ResolutionResult<ResolvedValue> {
    return resolveFromContext(path, this.getResolutionContext());
  }

  getResolutionContext(): VariableResolutionContext {
    return Object.freeze({
      lookup: (path: string): VariableResolutionLookup => this.lookupActivePath(path),
    });
  }

  getResolutionSnapshot(
    options: VariableResolutionSnapshotOptions = {},
  ): VariableResolutionSnapshot {
    const scope = options.modeOverrides ? 'scoped' : 'global';
    const effectiveModeMap = new Map(this.activeModesShadow);
    if (options.modeOverrides) {
      for (const [collectionId, modeId] of Object.entries(
        options.modeOverrides,
      )) {
        effectiveModeMap.set(collectionId, modeId);
      }
    }
    const effectiveModes = normalizedModeKey(
      Object.fromEntries(effectiveModeMap),
    );
    const projectionRevision = this.previewStore.getContextRevision(
      options.excludePreviewOwner,
    );
    const projectionContext = this.previewStore.getContextKey(
      options.excludePreviewOwner,
    );
    const key = `${this.storeVersionCounter}:${projectionContext}:${scope}:${effectiveModes}`;
    const ownerKey = options.excludePreviewOwner ?? null;
    let ownerSnapshots = this.resolutionSnapshots.get(ownerKey);
    const cached = ownerSnapshots?.get(key);
    if (cached) return cached;

    const values = options.modeOverrides
      ? this.getContextWithOverrides(
          { ...options.modeOverrides },
          options.excludePreviewOwner,
        )
      : options.excludePreviewOwner
        ? this.buildResolutionValues(
            (setId) => this.getSetStatus(setId),
            options.excludePreviewOwner,
          )
        : {
            flatContext: this.getFlatContext(),
            enabledPaths: this.getEnabledPaths(),
          };
    const snapshot = Object.freeze({
      ...values,
      revision: Object.freeze({
        storeVersion: this.storeVersionCounter,
        projectionRevision,
        scope,
        effectiveModes,
      }),
    });
    if (!ownerSnapshots) {
      ownerSnapshots = new Map();
      this.resolutionSnapshots.set(ownerKey, ownerSnapshots);
    }
    ownerSnapshots.set(key, snapshot);
    return snapshot;
  }

  getAffectedVariablePaths(changedPaths: Iterable<string>): readonly string[] {
    return this.dependencyIndex.getAffectedPaths(changedPaths);
  }

  private lookupActivePath(path: string): VariableResolutionLookup {
    let result: VariableResolutionLookup = { kind: 'Missing', path };
    for (const setId of this.getSetOrder()) {
      if (this.getSetStatus(setId) === 'disabled') continue;
      const candidates = this.getEffectiveVariablesAtPath(setId, path);
      if (candidates.length > 1) {
        result = {
          kind: 'Conflict',
          path,
          conflictingIds: Object.freeze(
            candidates.map((variable) => variable.id),
          ),
        };
        continue;
      }
      const variable = candidates[0];
      if (variable) result = { kind: 'Found', variable };
    }
    return result;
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
    // 1. Compute effective active modes: global overlaid with per-node overrides.
    const effectiveModes = new Map<string, string>();
    this.yActiveModes.forEach((modeId, collectionId) => {
      effectiveModes.set(collectionId, modeId);
    });
    for (const [collectionId, modeId] of Object.entries(overrides)) {
      effectiveModes.set(collectionId, modeId);
    }

    // 2. Derive per-set status from effectiveModes (mirrors
    //    applySetStatusesFromActiveModes, but without touching the Y.Doc).
    const effectiveStatuses = new Map<string, SetStatus>();
    for (const id of this.setStates.keys()) effectiveStatuses.set(id, 'disabled');
    for (const modeId of effectiveModes.values()) {
      const mode = this.modeShadow.get(modeId);
      if (!mode) continue;
      for (const cfg of mode.selectedSets) effectiveStatuses.set(cfg.setId, cfg.status);
    }

    return this.buildResolutionValues(
      (setId) => effectiveStatuses.get(setId) ?? 'disabled',
      excludePreviewOwner,
    );
  }

  // --- Base font size ---

  getBaseFontSize(): number {
    return this.baseFontSize;
  }

  setBaseFontSize(v: number): void {
    if (!Number.isFinite(v) || v <= 0) return;
    if (this.baseFontSize === v) return;
    this.baseFontSize = v;
    this.invalidateCache();
    this.bumpAndNotify({
      baseFontSizeChanged: true,
      resolutionContextChanged: true,
      origins: [this.origin],
    });
  }

  // --- Internals ---

  private findSetNameConflict(
    name: string,
    exceptId: string,
  ): NameConflictFailure<'VariableSetNameConflict'> | undefined {
    const conflictingIds = this.ownershipIndex
      .getSetNameOwners(name)
      .filter((id) => id !== exceptId);
    return conflictingIds.length > 0
      ? freezeResult({
          ok: false as const,
          reason: 'VariableSetNameConflict' as const,
          conflictingIds,
        })
      : undefined;
  }

  private findCollectionNameConflict(
    name: string,
    exceptId: string,
  ): NameConflictFailure<'VariableCollectionNameConflict'> | undefined {
    const conflictingIds = this.ownershipIndex
      .getCollectionNameOwners(name)
      .filter((id) => id !== exceptId);
    return conflictingIds.length > 0
      ? freezeResult({
          ok: false as const,
          reason: 'VariableCollectionNameConflict' as const,
          conflictingIds,
        })
      : undefined;
  }

  private findModeNameConflict(
    group: string,
    name: string,
    exceptId: string,
  ): NameConflictFailure<'VariableModeNameConflict'> | undefined {
    const conflictingIds = this.ownershipIndex
      .getModeNameOwners(group, name)
      .filter((id) => id !== exceptId);
    return conflictingIds.length > 0
      ? freezeResult({
          ok: false as const,
          reason: 'VariableModeNameConflict' as const,
          conflictingIds,
        })
      : undefined;
  }

  private lastSetIndex(): string | null {
    const entries = sortedEntriesBySysIndex(this.ySets);
    const last = entries[entries.length - 1];
    return last ? ((last[1].get(SYS_INDEX) as string | undefined) ?? null) : null;
  }

  private buildVariableYMap(variable: PreparedPersistedVariableRecord): Y.Map<unknown> {
    const yVar = new Y.Map<unknown>();
    yVar.set(VAR_PATH, variable.path);
    yVar.set(VAR_TYPE, variable.type);
    if (variable.description !== undefined) yVar.set(VAR_DESCRIPTION, variable.description);
    if (variable.scopes !== undefined) yVar.set(VAR_SCOPES, [...variable.scopes]);
    yVar.set(VAR_VALUE, variable.value);
    return yVar;
  }

  private writeSetStatuses(next: ReadonlyMap<string, SetStatus>): void {
    // Prune entries that no longer appear, then upsert the rest. Idempotent
    // writes to unchanged keys are cheap — Y.Map compares values.
    const keep = new Set(next.keys());
    this.ySetStatuses.forEach((_v, k) => {
      if (!keep.has(k)) this.ySetStatuses.delete(k);
    });
    for (const [k, v] of next) {
      if (this.ySetStatuses.get(k) !== v) this.ySetStatuses.set(k, v);
    }
  }

  private onSetsChanged(events: Y.YEvent<Y.AbstractType<unknown>>[]): void {
    const ownershipChanges: SetOwnershipChange[] = [];
    const changedSetSnapshots = new Set<string>();
    const changedSetIds = new Set<string>();
    const flatPathsChanged = new Set<string>();
    const variableChanges: MutableVariableRecordChange[] = [];
    let invalidateAllFlatCaches = false;
    let resolutionContextChanged = false;
    let shadowVariablesDecoded = 0;
    const recordVariableChange = (
      variableId: VariableId,
      previous: MaterializedVariable | undefined,
      current: MaterializedVariable | undefined,
    ): void => {
      if (previous) this.dependencyIndex.remove(previous);
      if (current) {
        this.dependencyIndex.upsert(this.previewStore.getEffective(current));
      }
      variableChanges.push({
        variableId,
        hadPrevious: previous !== undefined,
        ...(previous?.setId === undefined ? {} : { previousSetId: previous.setId }),
        ...(previous?.path === undefined ? {} : { previousPath: previous.path }),
        hasCurrent: current !== undefined,
        ...(current?.setId === undefined ? {} : { setId: current.setId }),
        ...(current?.path === undefined ? {} : { path: current.path }),
      });
    };
    for (const event of events) {
      if (event.target === this.ySets) {
        invalidateAllFlatCaches = true;
        resolutionContextChanged = true;
        for (const [key, change] of event.changes.keys) {
          const previous = this.setStates.get(key);
          changedSetIds.add(key);
          if (previous) ownershipChanges.push({ kind: 'remove', setId: key });
          if (change.action === 'delete') {
            if (previous) {
              for (const [variableId, variable] of previous.variables) {
                flatPathsChanged.add(variable.path);
                recordVariableChange(variableId, variable, undefined);
              }
            }
            this.setStates.delete(key);
            this.setSnapshots = this.setSnapshots.without(key);
            continue;
          }
          const ySet = this.ySets.get(key);
          if (!ySet) continue;
          const next = rebuildSetState(ySet, key);
          shadowVariablesDecoded += next.variables.size;
          this.setStates.set(key, next);
          changedSetSnapshots.add(key);
          const variableIds = new Set<VariableId>([
            ...(previous?.variables.keys() ?? []),
            ...next.variables.keys(),
          ]);
          for (const variableId of variableIds) {
            const before = previous?.variables.get(variableId);
            const after = next.variables.get(variableId);
            if (before?.path !== undefined) flatPathsChanged.add(before.path);
            if (after?.path !== undefined) flatPathsChanged.add(after.path);
            recordVariableChange(variableId, before, after);
          }
          ownershipChanges.push({
            kind: 'add',
            setId: key,
            ...ownershipSource(next),
          });
        }
        continue;
      }

      const setId = String(event.path[0]);
      const state = this.setStates.get(setId);
      const ySet = this.ySets.get(setId);
      if (!state || !ySet) continue;
      changedSetIds.add(setId);

      if (event.path.length === 1) {
        for (const key of event.changes.keys.keys()) {
          if (key === SYS_NAME) {
            const name = ySet.get(SYS_NAME);
            assertValidEntityName(name, 'sets.name');
            if (name !== state.name) {
              state.name = name;
              state.snapshot = null;
              changedSetSnapshots.add(setId);
              ownershipChanges.push({ kind: 'name', setId, name });
            }
          } else if (key === SYS_INDEX) {
            invalidateAllFlatCaches = true;
            resolutionContextChanged = true;
          } else if (key === SET_VARIABLES) {
            invalidateAllFlatCaches = true;
            resolutionContextChanged = true;
            ownershipChanges.push({ kind: 'remove', setId });
            const previousVariables = state.variables;
            const next = rebuildSetState(ySet, setId);
            shadowVariablesDecoded += next.variables.size;
            this.setStates.set(setId, next);
            changedSetSnapshots.add(setId);
            const variableIds = new Set<VariableId>([
              ...previousVariables.keys(),
              ...next.variables.keys(),
            ]);
            for (const variableId of variableIds) {
              const before = previousVariables.get(variableId);
              const after = next.variables.get(variableId);
              if (before?.path !== undefined) flatPathsChanged.add(before.path);
              if (after?.path !== undefined) flatPathsChanged.add(after.path);
              recordVariableChange(variableId, before, after);
            }
            ownershipChanges.push({
              kind: 'add',
              setId,
              ...ownershipSource(next),
            });
          }
        }
        continue;
      }

      if (String(event.path[1]) !== SET_VARIABLES) continue;
      const yVariables = ySet.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
      if (!yVariables) continue;

      if (event.path.length === 2) {
        for (const [rawVariableId, change] of event.changes.keys) {
          const variableId = rawVariableId as VariableId;
          for (const location of this.ownershipIndex.getLocations(variableId)) {
            flatPathsChanged.add(location.path);
          }
          const previous = state.variables.get(variableId);
          if (change.action === 'delete') {
            if (!previous?.path) continue;
            state.variables = state.variables.without(variableId);
            flatPathsChanged.add(previous.path);
            state.snapshot = null;
            changedSetSnapshots.add(setId);
            ownershipChanges.push({
              kind: 'variable',
              setId,
              variableId,
              previousPath: previous.path,
            });
            recordVariableChange(variableId, previous, undefined);
            continue;
          }
          const yVariable = yVariables.get(variableId);
          if (!yVariable) continue;
          const variable = deepFreeze(
            decodePersistedVariableRecord(yVariable, {
              setId,
              variableId,
            }),
          ) as MaterializedVariable;
          shadowVariablesDecoded += 1;
          state.variables = state.variables.withEntry(variableId, variable);
          if (previous?.path !== undefined) flatPathsChanged.add(previous.path);
          if (variable.path !== undefined) flatPathsChanged.add(variable.path);
          state.snapshot = null;
          changedSetSnapshots.add(setId);
          if (previous?.path !== variable.path) {
            ownershipChanges.push({
              kind: 'variable',
              setId,
              variableId,
              ...(previous?.path === undefined ? {} : { previousPath: previous.path }),
              ...(variable.path === undefined ? {} : { path: variable.path }),
            });
          }
          recordVariableChange(variableId, previous, variable);
        }
        continue;
      }

      const variableId = String(event.path[2]) as VariableId;
      for (const location of this.ownershipIndex.getLocations(variableId)) {
        flatPathsChanged.add(location.path);
      }
      const yVariable = yVariables.get(variableId);
      if (!yVariable) continue;
      const previous = state.variables.get(variableId);
      const variable = deepFreeze(
        decodePersistedVariableRecord(yVariable, {
          setId,
          variableId,
        }),
      ) as MaterializedVariable;
      shadowVariablesDecoded += 1;
      state.variables = state.variables.withEntry(variableId, variable);
      if (previous?.path !== undefined) flatPathsChanged.add(previous.path);
      if (variable.path !== undefined) flatPathsChanged.add(variable.path);
      state.snapshot = null;
      changedSetSnapshots.add(setId);
      if (previous?.path !== variable.path) {
        ownershipChanges.push({
          kind: 'variable',
          setId,
          variableId,
          ...(previous?.path === undefined ? {} : { previousPath: previous.path }),
          ...(variable.path === undefined ? {} : { path: variable.path }),
        });
      }
      recordVariableChange(variableId, previous, variable);
    }

    const ownershipStats =
      ownershipChanges.length > 0
        ? this.ownershipIndex.applySetChanges(ownershipChanges)
        : {
            variablesVisited: 0,
            pathBucketsVisited: 0,
            entityNameBucketsVisited: 0,
            conflictBucketsVisited: 0,
          };
    for (const setId of changedSetSnapshots) {
      const state = this.setStates.get(setId);
      if (state)
        this.setSnapshots = this.setSnapshots.withEntry(setId, materializeVariableSet(state));
    }
    const flatVariablesVisited = invalidateAllFlatCaches
      ? (this.invalidateCache(), 0)
      : this.refreshCachedPaths(flatPathsChanged);
    this.onVariableStoreWork?.({
      shadowVariablesDecoded,
      ownershipVariablesChanged: ownershipStats.variablesVisited,
      pathBucketsVisited: ownershipStats.pathBucketsVisited,
      entityNameBucketsVisited: ownershipStats.entityNameBucketsVisited,
      conflictBucketsVisited: ownershipStats.conflictBucketsVisited,
      flatVariablesVisited,
    });
    // `observeDeep` fires for both set-level changes (add/remove, sys:index)
    // and variable-level changes. Invalidate set-order + caches on every tick.
    this.setOrderCache = null;
    this.bumpAndNotify({
      variableChanges,
      changedPaths: flatPathsChanged,
      changedSetIds,
      resolutionContextChanged,
      origins: events.map((event) => event.transaction.origin),
    });
  }

  private onModesChanged(events: Y.YEvent<Y.AbstractType<unknown>>[]): void {
    const changedIds = changedTopLevelIds(events, this.yModes);
    const changes: ModeOwnershipChange[] = [];
    for (const id of changedIds) {
      const previous = this.modeShadow.get(id);
      const yMode = this.yModes.get(id);
      const mode = yMode ? rebuildModeShadow(yMode, id) : undefined;
      if (mode) this.modeShadow = this.modeShadow.withEntry(id, mode);
      else this.modeShadow = this.modeShadow.without(id);
      changes.push({
        id,
        ...(previous ? { previous } : {}),
        ...(mode ? { mode } : {}),
      });
    }
    this.ownershipIndex.applyModeChanges(changes);
    this.invalidateCache();
    this.bumpAndNotify({
      changedModeIds: changedIds,
      resolutionContextChanged: true,
      origins: events.map((event) => event.transaction.origin),
    });
  }

  private onCollectionsChanged(events: Y.YEvent<Y.AbstractType<unknown>>[]): void {
    const changedIds = changedTopLevelIds(events, this.yCollections);
    const changes: CollectionOwnershipChange[] = [];
    for (const id of changedIds) {
      const previous = this.collectionShadow.get(id);
      const yCollection = this.yCollections.get(id);
      const collection = yCollection ? rebuildCollectionShadow(yCollection, id) : undefined;
      if (collection) this.collectionShadow = this.collectionShadow.withEntry(id, collection);
      else this.collectionShadow = this.collectionShadow.without(id);
      changes.push({
        id,
        ...(previous ? { previous } : {}),
        ...(collection ? { collection } : {}),
      });
    }
    this.ownershipIndex.applyCollectionChanges(changes);
    // Collections don't alter cascade — no cache invalidation (§5.1).
    this.bumpAndNotify({
      changedCollectionIds: changedIds,
      resolutionContextChanged: true,
      origins: events.map((event) => event.transaction.origin),
    });
  }

  private onActiveModesChanged(event: Y.YMapEvent<string>): void {
    const activeModeChanges: MutableActiveModeChange[] = [];
    for (const [collectionId, change] of event.changes.keys) {
      if (change.action === 'delete') {
        activeModeChanges.push({
          collectionId,
          hadPrevious: change.oldValue !== undefined,
          ...(change.oldValue === undefined ? {} : { previousModeId: change.oldValue }),
          hasCurrent: false,
        });
        this.activeModesShadow = this.activeModesShadow.without(collectionId);
        continue;
      }
      const modeId = this.yActiveModes.get(collectionId);
      if (modeId !== undefined) {
        activeModeChanges.push({
          collectionId,
          hadPrevious: change.oldValue !== undefined,
          ...(change.oldValue === undefined ? {} : { previousModeId: change.oldValue }),
          hasCurrent: true,
          modeId,
        });
        this.activeModesShadow = this.activeModesShadow.withEntry(collectionId, modeId);
      }
    }
    this.invalidateCache();
    this.bumpAndNotify({
      activeModeChanges,
      resolutionContextChanged: true,
      origins: [event.transaction.origin],
    });
  }

  private onSetStatusesChanged(event: Y.YMapEvent<string>): void {
    this.invalidateCache();
    this.bumpAndNotify({
      changedSetStatusIds: event.changes.keys.keys(),
      resolutionContextChanged: true,
      origins: [event.transaction.origin],
    });
  }

  private invalidateCache(): void {
    this.flatContext = null;
    this.enabledPaths = null;
    this.resolutionSnapshots.clear();
  }

  private refreshDependencyEntries(variableId: VariableId): void {
    for (const location of this.ownershipIndex.getLocations(variableId)) {
      const canonical = this.setStates
        .get(location.setId)
        ?.variables.get(variableId);
      if (canonical) {
        this.dependencyIndex.upsert(this.previewStore.getEffective(canonical));
      }
    }
  }

  private invalidatePreviewCache(
    affectedOwners: readonly VariablePreviewOwner[],
  ): void {
    this.flatContext = null;
    this.enabledPaths = null;
    if (affectedOwners.length !== 1) {
      this.resolutionSnapshots.clear();
      return;
    }
    const unchangedOwner = affectedOwners[0]!;
    for (const owner of this.resolutionSnapshots.keys()) {
      if (owner !== unchangedOwner) this.resolutionSnapshots.delete(owner);
    }
  }

  private refreshCachedPaths(paths: ReadonlySet<string>): number {
    if (this.previewStore.hasPreviews()) {
      this.invalidateCache();
      return 0;
    }
    if (!this.flatContext || !this.enabledPaths) return 0;
    let variablesVisited = 0;
    for (const path of paths) {
      this.flatContext = this.flatContext.without(path);
      this.enabledPaths = this.enabledPaths.without(path);
      for (const setId of this.getSetOrder()) {
        const status = this.getSetStatus(setId);
        if (status === 'disabled') continue;
        variablesVisited += 1;
        const located = this.getVariableAtPath(setId, path);
        if (located.kind !== 'Found') continue;
        const canonical = this.setStates
          .get(setId)
          ?.variables.get(located.variableId);
        const variable = canonical
          ? this.previewStore.getEffective(canonical)
          : undefined;
        if (!variable || !this.isVariableResolvable(variable)) continue;
        this.flatContext = this.flatContext.withEntry(path, variable);
        this.enabledPaths =
          status === 'enabled'
            ? this.enabledPaths.withValue(path)
            : this.enabledPaths.without(path);
      }
    }
    return variablesVisited;
  }

  private rebuildCaches(): {
    flatContext: ReadonlyMap<string, Variable>;
    enabledPaths: ReadonlySet<string>;
  } {
    const values = this.buildResolutionValues((setId) =>
      this.getSetStatus(setId),
    );
    this.flatContext = values.flatContext as PersistentOrderedMap<
      string,
      Variable
    >;
    this.enabledPaths = values.enabledPaths as PersistentOrderedSet<string>;
    return {
      flatContext: this.flatContext,
      enabledPaths: this.enabledPaths,
    };
  }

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

  private getVariableYMap(setId: string): Y.Map<Y.Map<unknown>> | undefined {
    return this.ySets.get(setId)?.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
  }

  private isVariableResolvable(variable: Variable): boolean {
    if (variable.id === undefined || variable.setId === undefined || variable.path === undefined) {
      return false;
    }
    const location = this.getVariableLocation(variable.id);
    if (location.kind !== 'Found') return false;
    const path = this.getVariableAtPath(variable.setId, variable.path);
    return path.kind === 'Found' && path.variableId === variable.id;
  }

  private buildResolutionValues(
    statusForSet: (setId: string) => SetStatus,
    excludePreviewOwner?: VariablePreviewOwner,
  ): {
    flatContext: ReadonlyMap<string, Variable>;
    enabledPaths: ReadonlySet<string>;
  } {
    let context = emptyPersistentOrderedMap<string, Variable>();
    let enabled = PersistentOrderedSet.empty<string>();
    for (const setId of this.getSetOrder()) {
      const status = statusForSet(setId);
      if (status === 'disabled') continue;
      const set = this.setStates.get(setId);
      if (!set) continue;
      for (const [path, variables] of this.getEffectiveVariablesByPath(
        set,
        excludePreviewOwner,
      )) {
        if (variables.length !== 1) {
          context = context.without(path);
          enabled = enabled.without(path);
          continue;
        }
        context = context.withEntry(path, variables[0]!);
        enabled =
          status === 'enabled'
            ? enabled.withValue(path)
            : enabled.without(path);
      }
    }
    return freezeResult({ flatContext: context, enabledPaths: enabled });
  }

  private getEffectiveVariablesByPath(
    set: VariableSetState,
    excludePreviewOwner?: VariablePreviewOwner,
  ): Map<string, MaterializedVariable[]> {
    const paths = new Map<string, MaterializedVariable[]>();
    for (const canonical of set.variables.values()) {
      if (this.getVariableLocation(canonical.id).kind !== 'Found') continue;
      const variable = this.previewStore.getEffective(
        canonical,
        excludePreviewOwner,
      );
      if (variable.setId !== set.id) continue;
      const bucket = paths.get(variable.path);
      if (bucket) bucket.push(variable);
      else paths.set(variable.path, [variable]);
    }
    return paths;
  }

  private getEffectiveVariablesAtPath(
    setId: string,
    path: string,
  ): MaterializedVariable[] {
    const set = this.setStates.get(setId);
    if (!set) return [];
    return this.getEffectiveVariablesByPath(set).get(path) ?? [];
  }
}

function normalizedModeKey(modes: Readonly<Record<string, string>>): string {
  return Object.entries(modes)
    .sort(([left], [right]) => compareCodeUnits(left, right))
    .map(
      ([collectionId, modeId]) =>
        `${collectionId.length}:${collectionId}${modeId.length}:${modeId}`,
    )
    .join('|');
}

// ---------------------------------------------------------------------------

function createMutableVariableStoreChange(): MutableVariableStoreChange {
  return {
    canonicalChanged: false,
    variableChanges: new Map(),
    changedPaths: new Set(),
    changedSetIds: new Set(),
    changedModeIds: new Set(),
    changedCollectionIds: new Set(),
    activeModeChanges: new Map(),
    changedSetStatusIds: new Set(),
    previewVariableIds: new Set(),
    previewOwners: new Set(),
    origins: new Set(),
    baseFontSizeChanged: false,
    resolutionContextChanged: false,
  };
}

function mergeVariableStoreChange(
  target: MutableVariableStoreChange,
  input: VariableStoreChangeInput,
): void {
  for (const change of input.variableChanges ?? []) {
    const existing = target.variableChanges.get(change.variableId);
    if (!existing) {
      target.variableChanges.set(change.variableId, { ...change });
      continue;
    }
    existing.hasCurrent = change.hasCurrent;
    existing.setId = change.setId;
    existing.path = change.path;
  }
  for (const path of input.changedPaths ?? []) target.changedPaths.add(path);
  for (const setId of input.changedSetIds ?? []) target.changedSetIds.add(setId);
  for (const modeId of input.changedModeIds ?? []) target.changedModeIds.add(modeId);
  for (const collectionId of input.changedCollectionIds ?? [])
    target.changedCollectionIds.add(collectionId);
  for (const change of input.activeModeChanges ?? []) {
    const existing = target.activeModeChanges.get(change.collectionId);
    if (!existing) {
      target.activeModeChanges.set(change.collectionId, { ...change });
      continue;
    }
    existing.hasCurrent = change.hasCurrent;
    existing.modeId = change.modeId;
  }
  for (const setId of input.changedSetStatusIds ?? [])
    target.changedSetStatusIds.add(setId);
  for (const variableId of input.previewVariableIds ?? [])
    target.previewVariableIds.add(variableId);
  for (const owner of input.previewOwners ?? []) target.previewOwners.add(owner);
  for (const origin of input.origins ?? []) target.origins.add(origin);
  target.baseFontSizeChanged ||= input.baseFontSizeChanged === true;
  target.resolutionContextChanged ||= input.resolutionContextChanged === true;
}

function materializeVariableStoreChange(
  source: MutableVariableStoreChange,
  version: number,
  storeVersion: number,
  affectedPathsFor: (paths: Iterable<string>) => readonly string[],
): VariableStoreChange {
  const variableChanges = [...source.variableChanges.values()]
    .sort((left, right) => compareCodeUnits(left.variableId, right.variableId))
    .flatMap((change): VariableRecordChange[] => {
      if (!change.hadPrevious && !change.hasCurrent) return [];
      const kind = !change.hadPrevious
        ? 'added'
        : !change.hasCurrent
          ? 'removed'
          : 'changed';
      return [
        Object.freeze({
          kind,
          variableId: change.variableId,
          ...(change.previousSetId === undefined
            ? {}
            : { previousSetId: change.previousSetId }),
          ...(change.previousPath === undefined ? {} : { previousPath: change.previousPath }),
          ...(change.setId === undefined ? {} : { setId: change.setId }),
          ...(change.path === undefined ? {} : { path: change.path }),
        }),
      ];
    });
  const changedPaths = Object.freeze([...source.changedPaths].sort(compareCodeUnits));
  const activeModeChanges = [...source.activeModeChanges.values()]
    .sort((left, right) => compareCodeUnits(left.collectionId, right.collectionId))
    .flatMap((change): VariableActiveModeChange[] => {
      if (!change.hadPrevious && !change.hasCurrent) return [];
      return [
        Object.freeze({
          collectionId: change.collectionId,
          ...(change.previousModeId === undefined
            ? {}
            : { previousModeId: change.previousModeId }),
          ...(change.modeId === undefined ? {} : { modeId: change.modeId }),
        }),
      ];
    });
  return Object.freeze({
    version,
    storeVersion,
    variableChanges: Object.freeze(variableChanges),
    changedPaths,
    affectedPaths: Object.freeze([...affectedPathsFor(changedPaths)]),
    changedSetIds: Object.freeze([...source.changedSetIds].sort(compareCodeUnits)),
    changedModeIds: Object.freeze([...source.changedModeIds].sort(compareCodeUnits)),
    changedCollectionIds: Object.freeze(
      [...source.changedCollectionIds].sort(compareCodeUnits),
    ),
    activeModeChanges: Object.freeze(activeModeChanges),
    changedSetStatusIds: Object.freeze(
      [...source.changedSetStatusIds].sort(compareCodeUnits),
    ),
    previewVariableIds: Object.freeze(
      [...source.previewVariableIds].sort(compareCodeUnits),
    ),
    previewOwners: Object.freeze([...source.previewOwners]),
    origins: Object.freeze([...source.origins]),
    baseFontSizeChanged: source.baseFontSizeChanged,
    resolutionContextChanged: source.resolutionContextChanged,
  });
}

// ---------------------------------------------------------------------------

function changedTopLevelIds(
  events: readonly Y.YEvent<Y.AbstractType<unknown>>[],
  root: Y.Map<Y.Map<unknown>>,
): Set<string> {
  const ids = new Set<string>();
  for (const event of events) {
    if (event.target === root) {
      for (const id of event.changes.keys.keys()) ids.add(id);
    } else if (event.path.length > 0) {
      ids.add(String(event.path[0]));
    }
  }
  return ids;
}

function rebuildSetState(ySet: Y.Map<unknown>, setId: string): VariableSetState {
  assertMatchingIdentityString(ySet.get(SYS_ID), setId, 'sets.id');
  const name = ySet.get(SYS_NAME);
  assertValidEntityName(name, 'sets.name');
  const variables: Array<readonly [VariableId, MaterializedVariable]> = [];
  const yVariables = ySet.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
  yVariables?.forEach((yVariable, rawVariableId) => {
    const variableId = rawVariableId as VariableId;
    variables.push([
      variableId,
      deepFreeze(
        decodePersistedVariableRecord(yVariable, {
          setId,
          variableId,
        }),
      ) as MaterializedVariable,
    ]);
  });
  return {
    id: setId,
    name,
    variables: persistentOrderedMapFrom(variables),
    snapshot: null,
  };
}

function ownershipSource(state: VariableSetState): SetOwnershipSource {
  const variables = new Map<VariableId, string>();
  for (const [variableId, variable] of state.variables) {
    if (variable.path !== undefined) variables.set(variableId, variable.path);
  }
  return { name: state.name, variables };
}

function materializeVariableSet(state: VariableSetState): MaterializedVariableSet {
  if (state.snapshot) return state.snapshot;
  state.snapshot = Object.freeze({
    id: state.id,
    name: state.name,
    variables: state.variables,
  });
  return state.snapshot;
}

function syncStringMap(target: Y.Map<string>, source: ReadonlyMap<string, string>): void {
  for (const key of [...target.keys()]) {
    if (!source.has(key)) target.delete(key);
  }
  for (const [key, value] of source) {
    if (target.get(key) !== value) target.set(key, value);
  }
}

function freezeResult<T extends object>(result: T): T {
  return deepFreeze(result);
}

/**
 * Patch an existing variable Y.Map in place — only writes fields whose
 * incoming value differs from the current one. Preserves CRDT history on
 * unchanged fields and avoids bumping the Y.Map version for no-op edits.
 */
function patchVariableFields(yMap: Y.Map<unknown>, v: PreparedPersistedVariableRecord): void {
  if (yMap.get(VAR_PATH) !== v.path) yMap.set(VAR_PATH, v.path);
  if (yMap.get(VAR_TYPE) !== v.type) yMap.set(VAR_TYPE, v.type);
  if (!shallowEqual(yMap.get(VAR_VALUE), v.value)) {
    yMap.set(VAR_VALUE, v.value);
  }
  if (yMap.get(VAR_DESCRIPTION) !== v.description) {
    if (v.description === undefined) yMap.delete(VAR_DESCRIPTION);
    else yMap.set(VAR_DESCRIPTION, v.description);
  }
  if (!shallowEqual(yMap.get(VAR_SCOPES), v.scopes)) {
    if (v.scopes === undefined) yMap.delete(VAR_SCOPES);
    else yMap.set(VAR_SCOPES, [...v.scopes]);
  }
}

function sameLocation(left: VariableLocation, right: VariableLocation): boolean {
  return left.setId === right.setId && left.path === right.path;
}

function framedLocation(location: VariableLocation): string {
  return `${location.setId.length}:${location.setId}${location.path.length}:${location.path}`;
}

function variableNameConflictFailure(
  conflictingIds: readonly VariableId[],
): VariableNameConflictFailure {
  return deepFreeze({
    ok: false,
    reason: 'VariableNameConflict',
    conflictingIds: Object.freeze([...conflictingIds].sort(compareCodeUnits)),
  });
}

function invalidNameFailure(
  validation: { readonly ok: true } | { readonly ok: false; readonly reason: string },
): InvalidVariableNameFailure | undefined {
  return validation.ok
    ? undefined
    : Object.freeze({
        ok: false,
        reason: 'InvalidName',
        validationError: validation.reason,
      });
}
