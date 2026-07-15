/**
 * Yjs-backed VariableStore adapter. Mirrors the prior engine VariableStore
 * public API. Backing: five top-level Y.Maps — `sets`, `modes`, `collections`,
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
  type VariableCollectionRestoreResult,
  type VariableCollectionUpdateResult,
  type VariableModeCreateResult,
  type VariableModeRestoreResult,
  type VariableModeUpdateResult,
  type VariableNameConflictState,
  type VariableSetCreateResult,
  type VariableSetRestoreResult,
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
  deepFreezePersistedData,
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
import { ReadonlyMapView, ReadonlySetView } from './readonlyMapView';
import { isSetStatus, prepareVariableCollection, prepareVariableMode } from './preparedEntities';

type Listener = () => void;

interface VariableSetState {
  readonly id: string;
  name: string;
  readonly variables: Map<VariableId, MaterializedVariable>;
  variableRecordVersion: VariableRecordVersion;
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

  private readonly setStates = new Map<string, VariableSetState>();
  private readonly modeShadow = new Map<string, VariableMode>();
  private readonly collectionShadow = new Map<string, VariableCollection>();
  private readonly setShadowView = new LazyVariableSetMapView(this.setStates, (state) =>
    this.materializeSetState(state),
  );
  private readonly modeShadowView = new ReadonlyMapView(this.modeShadow);
  private readonly collectionShadowView = new ReadonlyMapView(this.collectionShadow);
  private readonly ownershipIndex: NameOwnershipIndex;

  private flatContext: Map<string, Variable> | null = null;
  private enabledPaths: Set<string> | null = null;
  private flatContextView: ReadonlyMap<string, Variable> | null = null;
  private enabledPathsView: ReadonlySet<string> | null = null;
  private setOrderCache: readonly string[] | null = null;

  private baseFontSize = 16;
  private versionCounter = 0;

  private readonly listeners = new Set<Listener>();

  private readonly setsObserver: (events: Y.YEvent<Y.AbstractType<unknown>>[]) => void;
  private readonly modesObserver: (events: Y.YEvent<Y.AbstractType<unknown>>[]) => void;
  private readonly collectionsObserver: (events: Y.YEvent<Y.AbstractType<unknown>>[]) => void;
  private readonly activeModesObserver: () => void;
  private readonly setStatusesObserver: () => void;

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

    this.ySets.forEach((yMap, id) =>
      this.setStates.set(
        id,
        rebuildSetState(yMap, id, (steps) => this.reportSnapshotLookup(steps)),
      ),
    );
    this.yModes.forEach((yMap, id) => this.modeShadow.set(id, rebuildModeShadow(yMap, id)));
    this.yCollections.forEach((yMap, id) =>
      this.collectionShadow.set(id, rebuildCollectionShadow(yMap, id)),
    );
    this.ownershipIndex = new NameOwnershipIndex(options.onOwnershipIndexRebuild);
    const setOwnershipSources = new Map<string, SetOwnershipSource>();
    for (const [setId, state] of this.setStates) {
      setOwnershipSources.set(setId, ownershipSource(state));
    }
    this.ownershipIndex.rebuildSetEntries(setOwnershipSources);
    this.ownershipIndex.rebuildModes(this.modeShadow);
    this.ownershipIndex.rebuildCollections(this.collectionShadow);

    this.setsObserver = (events) => this.onSetsChanged(events);
    this.modesObserver = (events) => this.onModesChanged(events);
    this.collectionsObserver = (events) => this.onCollectionsChanged(events);
    this.activeModesObserver = () => this.onActiveModesChanged();
    this.setStatusesObserver = () => this.onSetStatusesChanged();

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
  }

  // --- Version / subscribe ---

  getVersion(): number {
    return this.versionCounter;
  }

  subscribe(cb: Listener): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  // --- Sets ---

  getSets(): ReadonlyMap<string, MaterializedVariableSet> {
    return this.setShadowView;
  }

  getSet(id: string): MaterializedVariableSet | undefined {
    const state = this.setStates.get(id);
    return state ? this.materializeSetState(state) : undefined;
  }

  getSetOrder(): readonly string[] {
    if (!this.setOrderCache) {
      this.setOrderCache = Object.freeze(sortedEntriesBySysIndex(this.ySets).map(([id]) => id));
    }
    return this.setOrderCache;
  }

  addSet(set: VariableSet): VariableSetCreateResult {
    return this.addSetRecord(set, false);
  }

  /** @internal Snapshot/DTCG restore lane; names are ordinary stable-ID fields. */
  restoreSet(set: VariableSet): VariableSetRestoreResult {
    return this.addSetRecord(set, true);
  }

  /** Apply a completely preflighted import graph in one non-branching Yjs transaction. */
  restoreImportPlan(plan: VariableImportPlan): void {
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
    let previousSetIndex = this.lastSetIndex();
    for (const set of plan.sets) {
      if (this.ySets.has(set.id)) continue;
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
      if (this.yModes.has(mode.id)) continue;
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
      if (this.yCollections.has(collection.id)) continue;
      const yCollection = new Y.Map<unknown>();
      yCollection.set(SYS_ID, collection.id);
      yCollection.set(SYS_NAME, collection.name);
      yCollection.set(SYS_VERSION, 1);
      yCollection.set(COLLECTION_MODE_IDS, [...collection.modeIds]);
      collectionRecords.push([collection.id, yCollection]);
    }

    const activeModesChanged = !sameStringMap(this.yActiveModes, plan.activeModes);
    const setStatusesChanged = !sameStringMap(this.ySetStatuses, plan.setStatuses);
    const hasObservedWrite =
      setRecords.length > 0 ||
      modeRecords.length > 0 ||
      collectionRecords.length > 0 ||
      activeModesChanged ||
      setStatusesChanged;
    const baseFontSizeChanged = this.baseFontSize !== plan.baseFontSize;

    transact(this.ydoc, this.origin, () => {
      this.baseFontSize = plan.baseFontSize;
      for (const [id, ySet] of setRecords) this.ySets.set(id, ySet);
      for (const [id, yMode] of modeRecords) this.yModes.set(id, yMode);
      for (const [id, yCollection] of collectionRecords) this.yCollections.set(id, yCollection);
      syncStringMap(this.yActiveModes, plan.activeModes);
      this.writeSetStatuses(plan.setStatuses);
    });

    if (baseFontSizeChanged && !hasObservedWrite) {
      this.invalidateCache();
      this.bumpAndNotify();
    }
  }

  private addSetRecord(set: VariableSet, preserveNameConflict: false): VariableSetCreateResult;
  private addSetRecord(set: VariableSet, preserveNameConflict: true): VariableSetRestoreResult;
  private addSetRecord(
    set: VariableSet,
    preserveNameConflict: boolean,
  ): VariableSetCreateResult | VariableSetRestoreResult {
    assertValidIdentityString(set.id, 'sets.id');
    if (this.ySets.has(set.id)) return freezeResult({ ok: true, setId: set.id });
    const validName = invalidNameFailure(validateName(set.name));
    if (validName) return validName;
    if (!preserveNameConflict) {
      const setConflict = this.findSetNameConflict(set.name, set.id);
      if (setConflict) return setConflict;
    }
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
        input: deepFreezePersistedData(structuredClone(input)),
        variables,
      });
    }
    transact(this.ydoc, this.origin, () => {
      for (const item of plan) item.variables.delete(item.input.variableId);
    });
    return deepFreezePersistedData({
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
    return deepFreezePersistedData({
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
    return this.modeShadowView;
  }

  addVariableMode(mode: VariableMode): VariableModeCreateResult {
    return this.addVariableModeRecord(mode, false);
  }

  /** @internal Snapshot/DTCG restore lane; names are ordinary stable-ID fields. */
  restoreVariableMode(mode: VariableMode): VariableModeRestoreResult {
    return this.addVariableModeRecord(mode, true);
  }

  private addVariableModeRecord(
    mode: VariableMode,
    preserveNameConflict: false,
  ): VariableModeCreateResult;
  private addVariableModeRecord(
    mode: VariableMode,
    preserveNameConflict: true,
  ): VariableModeRestoreResult;
  private addVariableModeRecord(
    mode: VariableMode,
    preserveNameConflict: boolean,
  ): VariableModeCreateResult | VariableModeRestoreResult {
    const preparedMode = prepareVariableMode(mode);
    if (this.yModes.has(preparedMode.id))
      return freezeResult({ ok: true, modeId: preparedMode.id });
    const validName = invalidNameFailure(validateName(preparedMode.name));
    if (validName) return validName;
    const validGroup = invalidNameFailure(validateName(preparedMode.group));
    if (validGroup) return validGroup;
    if (!preserveNameConflict) {
      const conflict = this.findModeNameConflict(
        preparedMode.group,
        preparedMode.name,
        preparedMode.id,
      );
      if (conflict) return conflict;
    }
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
    return this.collectionShadowView;
  }

  addVariableCollection(collection: VariableCollection): VariableCollectionCreateResult {
    return this.addVariableCollectionRecord(collection, false);
  }

  /** @internal Snapshot/DTCG restore lane; names are ordinary stable-ID fields. */
  restoreVariableCollection(collection: VariableCollection): VariableCollectionRestoreResult {
    return this.addVariableCollectionRecord(collection, true);
  }

  private addVariableCollectionRecord(
    collection: VariableCollection,
    preserveNameConflict: false,
  ): VariableCollectionCreateResult;
  private addVariableCollectionRecord(
    collection: VariableCollection,
    preserveNameConflict: true,
  ): VariableCollectionRestoreResult;
  private addVariableCollectionRecord(
    collection: VariableCollection,
    preserveNameConflict: boolean,
  ): VariableCollectionCreateResult | VariableCollectionRestoreResult {
    const preparedCollection = prepareVariableCollection(collection);
    if (this.yCollections.has(preparedCollection.id)) {
      return freezeResult({ ok: true, collectionId: preparedCollection.id });
    }
    const validName = invalidNameFailure(validateName(preparedCollection.name));
    if (validName) return validName;
    if (!preserveNameConflict) {
      const conflict = this.findCollectionNameConflict(
        preparedCollection.name,
        preparedCollection.id,
      );
      if (conflict) return conflict;
    }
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
    const out = new Map<string, string>();
    this.yActiveModes.forEach((modeId, collectionId) => out.set(collectionId, modeId));
    return new ReadonlyMapView(out);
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
    if (!this.flatContext || !this.flatContextView) this.rebuildCaches();
    return this.flatContextView!;
  }

  getEnabledPaths(): ReadonlySet<string> {
    if (!this.enabledPaths || !this.enabledPathsView) this.rebuildCaches();
    return this.enabledPathsView!;
  }

  resolve(path: string): ResolvedValue | undefined {
    return resolveFromContext(path, this.getFlatContext());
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

    // 3. Walk sets in order, building the flat context (mirrors rebuildCaches).
    const context = new Map<string, Variable>();
    const enabled = new Set<string>();
    for (const setId of this.getSetOrder()) {
      const status = effectiveStatuses.get(setId) ?? 'disabled';
      if (status === 'disabled') continue;
      const set = this.setStates.get(setId);
      if (!set) continue;
      for (const variable of set.variables.values()) {
        if (!this.isVariableResolvable(variable)) continue;
        const path = variable.path ?? variable.name;
        context.set(path, variable);
        if (status === 'enabled') enabled.add(path);
        else enabled.delete(path);
      }
    }
    return freezeResult({
      flatContext: new ReadonlyMapView(context),
      enabledPaths: new ReadonlySetView(enabled),
    });
  }

  // --- Base font size ---

  getBaseFontSize(): number {
    return this.baseFontSize;
  }

  setBaseFontSize(v: number): void {
    if (!Number.isFinite(v) || v <= 0) return;
    this.baseFontSize = v;
    this.invalidateCache();
    this.bumpAndNotify();
  }

  // --- Internals ---

  private materializeSetState(state: VariableSetState): MaterializedVariableSet {
    if (state.snapshot) return state.snapshot;
    return materializeVariableSet(state);
  }

  private reportSnapshotLookup(steps: number): void {
    this.onVariableStoreWork?.({
      shadowVariablesDecoded: 0,
      ownershipVariablesChanged: 0,
      pathBucketsVisited: 0,
      entityNameBucketsVisited: 0,
      conflictBucketsVisited: 0,
      snapshotVariablesVisited: 1,
      snapshotLookupSteps: steps,
      flatVariablesVisited: 0,
    });
  }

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
    const flatPathsChanged = new Set<string>();
    let invalidateAllFlatCaches = false;
    let shadowVariablesDecoded = 0;
    for (const event of events) {
      if (event.target === this.ySets) {
        invalidateAllFlatCaches = true;
        for (const [key, change] of event.changes.keys) {
          const previous = this.setStates.get(key);
          if (previous) ownershipChanges.push({ kind: 'remove', setId: key });
          if (change.action === 'delete') {
            this.setStates.delete(key);
            continue;
          }
          const ySet = this.ySets.get(key);
          if (!ySet) continue;
          const next = rebuildSetState(ySet, key, (steps) => this.reportSnapshotLookup(steps));
          shadowVariablesDecoded += next.variables.size;
          this.setStates.set(key, next);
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

      if (event.path.length === 1) {
        for (const key of event.changes.keys.keys()) {
          if (key === SYS_NAME) {
            const name = ySet.get(SYS_NAME);
            assertValidEntityName(name, 'sets.name');
            if (name !== state.name) {
              state.name = name;
              state.snapshot = null;
              ownershipChanges.push({ kind: 'name', setId, name });
            }
          } else if (key === SYS_INDEX) {
            invalidateAllFlatCaches = true;
          } else if (key === SET_VARIABLES) {
            invalidateAllFlatCaches = true;
            ownershipChanges.push({ kind: 'remove', setId });
            const next = rebuildSetState(ySet, setId, (steps) => this.reportSnapshotLookup(steps));
            shadowVariablesDecoded += next.variables.size;
            this.setStates.set(setId, next);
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
          const previous = state.variables.get(variableId);
          if (change.action === 'delete') {
            if (!previous?.path) continue;
            state.variables.delete(variableId);
            flatPathsChanged.add(previous.path);
            state.variableRecordVersion = appendVariableRecordVersion(
              state.variableRecordVersion,
              variableId,
              VARIABLE_RECORD_DELETED,
            );
            state.snapshot = null;
            ownershipChanges.push({
              kind: 'variable',
              setId,
              variableId,
              previousPath: previous.path,
            });
            continue;
          }
          const yVariable = yVariables.get(variableId);
          if (!yVariable) continue;
          const variable = deepFreezePersistedData(
            decodePersistedVariableRecord(yVariable, {
              setId,
              variableId,
            }),
          ) as MaterializedVariable;
          shadowVariablesDecoded += 1;
          state.variables.set(variableId, variable);
          if (previous?.path !== undefined) flatPathsChanged.add(previous.path);
          if (variable.path !== undefined) flatPathsChanged.add(variable.path);
          state.variableRecordVersion = appendVariableRecordVersion(
            state.variableRecordVersion,
            variableId,
            variable,
          );
          state.snapshot = null;
          if (previous?.path !== variable.path) {
            ownershipChanges.push({
              kind: 'variable',
              setId,
              variableId,
              ...(previous?.path === undefined ? {} : { previousPath: previous.path }),
              ...(variable.path === undefined ? {} : { path: variable.path }),
            });
          }
        }
        continue;
      }

      const variableId = String(event.path[2]) as VariableId;
      const yVariable = yVariables.get(variableId);
      if (!yVariable) continue;
      const previous = state.variables.get(variableId);
      const variable = deepFreezePersistedData(
        decodePersistedVariableRecord(yVariable, {
          setId,
          variableId,
        }),
      ) as MaterializedVariable;
      shadowVariablesDecoded += 1;
      state.variables.set(variableId, variable);
      if (previous?.path !== undefined) flatPathsChanged.add(previous.path);
      if (variable.path !== undefined) flatPathsChanged.add(variable.path);
      state.variableRecordVersion = appendVariableRecordVersion(
        state.variableRecordVersion,
        variableId,
        variable,
      );
      state.snapshot = null;
      if (previous?.path !== variable.path) {
        ownershipChanges.push({
          kind: 'variable',
          setId,
          variableId,
          ...(previous?.path === undefined ? {} : { previousPath: previous.path }),
          ...(variable.path === undefined ? {} : { path: variable.path }),
        });
      }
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
    const flatVariablesVisited = invalidateAllFlatCaches
      ? (this.invalidateCache(), 0)
      : this.refreshCachedPaths(flatPathsChanged);
    this.onVariableStoreWork?.({
      shadowVariablesDecoded,
      ownershipVariablesChanged: ownershipStats.variablesVisited,
      pathBucketsVisited: ownershipStats.pathBucketsVisited,
      entityNameBucketsVisited: ownershipStats.entityNameBucketsVisited,
      conflictBucketsVisited: ownershipStats.conflictBucketsVisited,
      snapshotVariablesVisited: 0,
      snapshotLookupSteps: 0,
      flatVariablesVisited,
    });
    // `observeDeep` fires for both set-level changes (add/remove, sys:index)
    // and variable-level changes. Invalidate set-order + caches on every tick.
    this.setOrderCache = null;
    this.bumpAndNotify();
  }

  private onModesChanged(events: Y.YEvent<Y.AbstractType<unknown>>[]): void {
    const changedIds = changedTopLevelIds(events, this.yModes);
    const changes: ModeOwnershipChange[] = [];
    for (const id of changedIds) {
      const previous = this.modeShadow.get(id);
      const yMode = this.yModes.get(id);
      const mode = yMode ? rebuildModeShadow(yMode, id) : undefined;
      if (mode) this.modeShadow.set(id, mode);
      else this.modeShadow.delete(id);
      changes.push({
        id,
        ...(previous ? { previous } : {}),
        ...(mode ? { mode } : {}),
      });
    }
    this.ownershipIndex.applyModeChanges(changes);
    this.invalidateCache();
    this.bumpAndNotify();
  }

  private onCollectionsChanged(events: Y.YEvent<Y.AbstractType<unknown>>[]): void {
    const changedIds = changedTopLevelIds(events, this.yCollections);
    const changes: CollectionOwnershipChange[] = [];
    for (const id of changedIds) {
      const previous = this.collectionShadow.get(id);
      const yCollection = this.yCollections.get(id);
      const collection = yCollection ? rebuildCollectionShadow(yCollection, id) : undefined;
      if (collection) this.collectionShadow.set(id, collection);
      else this.collectionShadow.delete(id);
      changes.push({
        id,
        ...(previous ? { previous } : {}),
        ...(collection ? { collection } : {}),
      });
    }
    this.ownershipIndex.applyCollectionChanges(changes);
    // Collections don't alter cascade — no cache invalidation (§5.1).
    this.bumpAndNotify();
  }

  private onActiveModesChanged(): void {
    this.invalidateCache();
    this.bumpAndNotify();
  }

  private onSetStatusesChanged(): void {
    this.invalidateCache();
    this.bumpAndNotify();
  }

  private invalidateCache(): void {
    this.flatContext = null;
    this.enabledPaths = null;
    this.flatContextView = null;
    this.enabledPathsView = null;
  }

  private refreshCachedPaths(paths: ReadonlySet<string>): number {
    if (!this.flatContext || !this.enabledPaths) return 0;
    let variablesVisited = 0;
    for (const path of paths) {
      this.flatContext.delete(path);
      this.enabledPaths.delete(path);
      for (const setId of this.getSetOrder()) {
        const status = this.getSetStatus(setId);
        if (status === 'disabled') continue;
        const located = this.getVariableAtPath(setId, path);
        if (located.kind !== 'Found') continue;
        const variable = this.setStates.get(setId)?.variables.get(located.variableId);
        if (!variable || !this.isVariableResolvable(variable)) continue;
        variablesVisited += 1;
        this.flatContext.set(path, variable);
        if (status === 'enabled') this.enabledPaths.add(path);
        else this.enabledPaths.delete(path);
      }
    }
    return variablesVisited;
  }

  private rebuildCaches(): {
    flatContext: ReadonlyMap<string, Variable>;
    enabledPaths: ReadonlySet<string>;
  } {
    const context = new Map<string, Variable>();
    const enabled = new Set<string>();
    for (const setId of this.getSetOrder()) {
      const status = this.getSetStatus(setId);
      if (status === 'disabled') continue;
      const set = this.setStates.get(setId);
      if (!set) continue;
      for (const variable of set.variables.values()) {
        if (!this.isVariableResolvable(variable)) continue;
        const path = variable.path ?? variable.name;
        context.set(path, variable);
        if (status === 'enabled') enabled.add(path);
        else enabled.delete(path);
      }
    }
    this.flatContext = context;
    this.enabledPaths = enabled;
    this.flatContextView = new ReadonlyMapView(context);
    this.enabledPathsView = new ReadonlySetView(enabled);
    return {
      flatContext: this.flatContextView,
      enabledPaths: this.enabledPathsView,
    };
  }

  private bumpAndNotify(): void {
    this.versionCounter++;
    for (const cb of [...this.listeners]) cb();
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

function rebuildSetState(
  ySet: Y.Map<unknown>,
  setId: string,
  onSnapshotLookup?: (steps: number) => void,
): VariableSetState {
  assertMatchingIdentityString(ySet.get(SYS_ID), setId, 'sets.id');
  const name = ySet.get(SYS_NAME);
  assertValidEntityName(name, 'sets.name');
  const variables = new Map<VariableId, MaterializedVariable>();
  const yVariables = ySet.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
  yVariables?.forEach((yVariable, rawVariableId) => {
    const variableId = rawVariableId as VariableId;
    variables.set(
      variableId,
      deepFreezePersistedData(
        decodePersistedVariableRecord(yVariable, {
          setId,
          variableId,
        }),
      ) as MaterializedVariable,
    );
  });
  return {
    id: setId,
    name,
    variables,
    variableRecordVersion: rootVariableRecordVersion(variables, onSnapshotLookup),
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

const VARIABLE_RECORD_DELETED = Symbol('variable-record-deleted');
type VariableRecordValue = MaterializedVariable | typeof VARIABLE_RECORD_DELETED;

interface VariableRecordVersion {
  readonly history: VariableRecordHistory;
  readonly revision: number;
  record: Readonly<Record<string, MaterializedVariable>> | null;
  materialized: ReadonlyMap<VariableId, MaterializedVariable> | null;
}

interface VariableRecordChange {
  readonly revision: number;
  readonly value: VariableRecordValue;
}

interface VariableRecordHistory {
  readonly base: ReadonlyMap<VariableId, MaterializedVariable>;
  readonly changesById: Map<VariableId, VariableRecordChange[]>;
  revision: number;
  readonly onLookup?: (steps: number) => void;
}

function rootVariableRecordVersion(
  variables: ReadonlyMap<VariableId, MaterializedVariable>,
  onLookup?: (steps: number) => void,
): VariableRecordVersion {
  const history: VariableRecordHistory = {
    base: new Map(variables),
    changesById: new Map(),
    revision: 0,
    ...(onLookup ? { onLookup } : {}),
  };
  return {
    history,
    revision: 0,
    record: null,
    materialized: null,
  };
}

function appendVariableRecordVersion(
  parent: VariableRecordVersion,
  variableId: VariableId,
  value: VariableRecordValue,
): VariableRecordVersion {
  const history = parent.history;
  history.revision += 1;
  const changes = history.changesById.get(variableId) ?? [];
  changes.push({ revision: history.revision, value });
  history.changesById.set(variableId, changes);
  return {
    history,
    revision: history.revision,
    record: null,
    materialized: null,
  };
}

function materializeVariableRecordVersion(
  version: VariableRecordVersion,
): ReadonlyMap<VariableId, MaterializedVariable> {
  if (version.materialized) return version.materialized;
  const result = new Map(version.history.base);
  for (const [variableId] of version.history.changesById) {
    const value = resolveVariableRecord(version, variableId, false);
    if (value === undefined) result.delete(variableId);
    else result.set(variableId, value);
  }
  version.materialized = result;
  return result;
}

function resolveVariableRecord(
  version: VariableRecordVersion,
  variableId: string,
  report = true,
): MaterializedVariable | undefined {
  const changes = version.history.changesById.get(variableId as VariableId);
  let steps = 0;
  if (changes) {
    let low = 0;
    let high = changes.length - 1;
    let found: VariableRecordChange | undefined;
    while (low <= high) {
      steps += 1;
      const middle = (low + high) >>> 1;
      const candidate = changes[middle]!;
      if (candidate.revision <= version.revision) {
        found = candidate;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    if (found) {
      if (report) version.history.onLookup?.(steps);
      return found.value === VARIABLE_RECORD_DELETED
        ? undefined
        : (found.value as MaterializedVariable);
    }
  }
  if (report) version.history.onLookup?.(steps);
  return version.history.base.get(variableId as VariableId);
}

function readonlyVariableRecord(
  version: VariableRecordVersion,
): Readonly<Record<string, MaterializedVariable>> {
  if (version.record) return version.record;
  const target = Object.create(null) as Record<string, MaterializedVariable>;
  version.record = new Proxy(target, {
    get: (_target, property) =>
      typeof property === 'string' ? resolveVariableRecord(version, property) : undefined,
    has: (_target, property) =>
      typeof property === 'string' && resolveVariableRecord(version, property) !== undefined,
    ownKeys: () => [...materializeVariableRecordVersion(version).keys()],
    getOwnPropertyDescriptor: (_target, property) => {
      if (typeof property !== 'string') return undefined;
      const value = resolveVariableRecord(version, property);
      return value === undefined
        ? undefined
        : { configurable: true, enumerable: true, writable: false, value };
    },
    set: () => {
      throw new TypeError('Variable records are read-only');
    },
    deleteProperty: () => {
      throw new TypeError('Variable records are read-only');
    },
    defineProperty: () => {
      throw new TypeError('Variable records are read-only');
    },
    setPrototypeOf: () => {
      throw new TypeError('Variable records are read-only');
    },
  });
  return version.record;
}

function materializeVariableSet(state: VariableSetState): MaterializedVariableSet {
  if (state.snapshot) return state.snapshot;
  state.snapshot = Object.freeze({
    id: state.id,
    name: state.name,
    variables: readonlyVariableRecord(state.variableRecordVersion),
  });
  return state.snapshot;
}

class LazyVariableSetMapView implements ReadonlyMap<string, MaterializedVariableSet> {
  readonly #source: ReadonlyMap<string, VariableSetState>;
  readonly #materialize: (state: VariableSetState) => MaterializedVariableSet;

  constructor(
    source: ReadonlyMap<string, VariableSetState>,
    materialize: (state: VariableSetState) => MaterializedVariableSet,
  ) {
    this.#source = source;
    this.#materialize = materialize;
    Object.freeze(this);
  }

  get size(): number {
    return this.#source.size;
  }
  get(key: string): MaterializedVariableSet | undefined {
    const state = this.#source.get(key);
    return state ? this.#materialize(state) : undefined;
  }
  has(key: string): boolean {
    return this.#source.has(key);
  }
  *entries(): MapIterator<[string, MaterializedVariableSet]> {
    for (const [key, state] of this.#source) yield [key, this.#materialize(state)];
  }
  keys(): MapIterator<string> {
    return this.#source.keys();
  }
  *values(): MapIterator<MaterializedVariableSet> {
    for (const state of this.#source.values()) yield this.#materialize(state);
  }
  forEach(
    callbackfn: (
      value: MaterializedVariableSet,
      key: string,
      map: ReadonlyMap<string, MaterializedVariableSet>,
    ) => void,
    thisArg?: unknown,
  ): void {
    for (const [key, value] of this.entries()) callbackfn.call(thisArg, value, key, this);
  }
  [Symbol.iterator](): MapIterator<[string, MaterializedVariableSet]> {
    return this.entries();
  }
}

function sameStringMap(source: Y.Map<string>, target: ReadonlyMap<string, string>): boolean {
  if (source.size !== target.size) return false;
  for (const [key, value] of target) {
    if (source.get(key) !== value) return false;
  }
  return true;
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
  return deepFreezePersistedData(result);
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
  return deepFreezePersistedData({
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
