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
  VariableBatchRenameFailure,
  VariableBatchRenameMove,
  VariableId,
  VariableIdentityPolicy,
  VariableLocation,
  VariableLocationResult,
  VariableMode,
  VariablePathConflictFailure,
  VariablePathResult,
  VariableSet,
} from './types';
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
import {
  rebuildCollectionShadow,
  rebuildModeShadow,
  rebuildSetShadow,
} from './shadow';
import { indexAfter, sortedEntriesBySysIndex } from '../crdt/FractionalIndex';
import { deepClone } from '../utils/clone';
import { shallowEqual } from '../utils/equality';
import { createVariableId, parseVariableId } from './identity';

type Listener = () => void;

export class VariableStore {
  private readonly ydoc: Y.Doc;
  private readonly ySets: Y.Map<Y.Map<unknown>>;
  private readonly yModes: Y.Map<Y.Map<unknown>>;
  private readonly yCollections: Y.Map<Y.Map<unknown>>;
  private readonly yActiveModes: Y.Map<string>;
  private readonly ySetStatuses: Y.Map<string>;
  private readonly origin: unknown;

  private readonly setShadow = new Map<string, VariableSet>();
  private readonly modeShadow = new Map<string, VariableMode>();
  private readonly collectionShadow = new Map<string, VariableCollection>();
  /** Derived from canonical ID-keyed set maps. Never persisted as competing truth. */
  private readonly locationsByVariableId = new Map<VariableId, readonly VariableLocation[]>();
  /** Derived same-set visible-path ownership. Never persisted as competing truth. */
  private readonly variableIdsBySetAndPath = new Map<string, Map<string, readonly VariableId[]>>();

  private flatContext: Map<string, Variable> | null = null;
  private enabledPaths: Set<string> | null = null;
  private setOrderCache: readonly string[] | null = null;

  private baseFontSize = 16;
  private versionCounter = 0;

  private readonly listeners = new Set<Listener>();

  private readonly setsObserver: (events: Y.YEvent<Y.AbstractType<unknown>>[]) => void;
  private readonly modesObserver: () => void;
  private readonly collectionsObserver: () => void;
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
  ) {
    this.ydoc = ydoc;
    this.ySets = ySets;
    this.yModes = yModes;
    this.yCollections = yCollections;
    this.yActiveModes = yActiveModes;
    this.ySetStatuses = ySetStatuses;
    this.origin = origin;

    this.ySets.forEach((yMap, id) => this.setShadow.set(id, rebuildSetShadow(yMap)));
    this.rebuildLocationIndex();
    this.yModes.forEach((yMap, id) => this.modeShadow.set(id, rebuildModeShadow(yMap)));
    this.yCollections.forEach((yMap, id) => this.collectionShadow.set(id, rebuildCollectionShadow(yMap)));

    this.setsObserver = (events) => this.onSetsChanged(events);
    this.modesObserver = () => this.onModesChanged();
    this.collectionsObserver = () => this.onCollectionsChanged();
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

  getSets(): ReadonlyMap<string, VariableSet> {
    return this.setShadow;
  }

  getSet(id: string): VariableSet | undefined {
    return this.setShadow.get(id);
  }

  getSetOrder(): readonly string[] {
    if (!this.setOrderCache) {
      this.setOrderCache = sortedEntriesBySysIndex(this.ySets).map(([id]) => id);
    }
    return this.setOrderCache;
  }

  addSet(set: VariableSet): void {
    if (this.ySets.has(set.id)) return;
    const preparedVariables: Array<readonly [string, Variable, string]> = [];
    const idsByPath = new Map<string, VariableId[]>();
    for (const [variableId, variable] of Object.entries(set.variables)) {
      const path = variable.path;
      if (variable.id !== variableId || typeof path !== 'string') {
        throw new Error(
          `VariableStore rejected legacy path-keyed variable shape at ${set.id}/${variableId}`,
        );
      }
      if (this.getVariableLocation(variable.id).kind !== 'Missing') {
        throw new Error(`IdentityAlreadyLive: ${variableId}`);
      }
      const pathIds = idsByPath.get(path) ?? [];
      pathIds.push(variable.id);
      idsByPath.set(path, pathIds);
      preparedVariables.push([variableId, variable, path]);
    }
    for (const [path, variableIds] of idsByPath) {
      if (variableIds.length > 1) {
        variableIds.sort(compareStrings);
        throw new Error(
          `VariablePathConflict: ${set.id}/${path} (${variableIds.join(', ')})`,
        );
      }
    }
    transact(this.ydoc, this.origin, () => {
      const yMap = new Y.Map<unknown>();
      yMap.set(SYS_ID, set.id);
      yMap.set(SYS_NAME, set.name);
      yMap.set(SYS_VERSION, 1);
      yMap.set(SYS_INDEX, indexAfter(this.lastSetIndex()));
      const yVars = new Y.Map<Y.Map<unknown>>();
      for (const [variableId, variable, path] of preparedVariables) {
        yVars.set(variableId, this.buildVariableYMap(variable, path));
      }
      yMap.set(SET_VARIABLES, yVars);
      this.ySets.set(set.id, yMap);
    });
  }

  updateSet(id: string, partial: Partial<Omit<VariableSet, 'id'>>): void {
    transact(this.ydoc, this.origin, () => {
      const yMap = this.ySets.get(id);
      if (!yMap) return;
      if (partial.name !== undefined) yMap.set(SYS_NAME, partial.name);
    });
  }

  removeSet(id: string): void {
    transact(this.ydoc, this.origin, () => {
      this.ySets.delete(id);
      this.ySetStatuses.delete(id);
    });
  }

  reorderSets(newOrder: readonly string[]): void {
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
    return (this.ySetStatuses.get(id) as SetStatus | undefined) ?? 'enabled';
  }

  setSetStatus(id: string, status: SetStatus): void {
    if (!this.ySets.has(id)) return;
    // Manual override: capture the current per-set statuses, clear active
    // mode selections (since we no longer derive statuses from a mode), and
    // write statuses back with the override applied.
    transact(this.ydoc, this.origin, () => {
      const statuses = new Map<string, SetStatus>();
      for (const sid of this.setShadow.keys()) {
        statuses.set(sid, this.getSetStatus(sid));
      }
      statuses.set(id, status);
      this.yActiveModes.clear();
      this.writeSetStatuses(statuses);
    });
  }

  // --- Variables inside a set ---

  getVariableLocation(variableId: VariableId): VariableLocationResult {
    const locations = this.locationsByVariableId.get(variableId) ?? [];
    if (locations.length === 0) return { kind: 'Missing', variableId };
    if (locations.length === 1) {
      return { kind: 'Found', variableId, location: locations[0]! };
    }
    return { kind: 'VariableLocationConflict', variableId, locations };
  }

  getVariableLocationConflicts(): readonly Extract<
    VariableLocationResult,
    { readonly kind: 'VariableLocationConflict' }
  >[] {
    const conflicts: Extract<
      VariableLocationResult,
      { readonly kind: 'VariableLocationConflict' }
    >[] = [];
    for (const variableId of [...this.locationsByVariableId.keys()].sort(compareStrings)) {
      const result = this.getVariableLocation(variableId);
      if (result.kind === 'VariableLocationConflict') conflicts.push(result);
    }
    return conflicts;
  }

  getVariableAtPath(setId: string, path: string): VariablePathResult {
    const variableIds = this.variableIdsBySetAndPath.get(setId)?.get(path) ?? [];
    if (variableIds.length === 0) return { kind: 'Missing', setId, path };
    if (variableIds.length === 1) {
      const variableId = variableIds[0];
      if (variableId) return { kind: 'Found', setId, path, variableId };
    }
    return { kind: 'VariablePathConflict', setId, path, variableIds };
  }

  getVariablePathConflicts(): readonly Extract<
    VariablePathResult,
    { readonly kind: 'VariablePathConflict' }
  >[] {
    const conflicts: Extract<
      VariablePathResult,
      { readonly kind: 'VariablePathConflict' }
    >[] = [];
    for (const setId of [...this.variableIdsBySetAndPath.keys()].sort(compareStrings)) {
      const paths = this.variableIdsBySetAndPath.get(setId);
      if (!paths) continue;
      for (const path of [...paths.keys()].sort(compareStrings)) {
        const result = this.getVariableAtPath(setId, path);
        if (result.kind === 'VariablePathConflict') conflicts.push(result);
      }
    }
    return conflicts;
  }

  getVariable(variableId: VariableId): Variable | undefined {
    const location = this.getVariableLocation(variableId);
    if (location.kind !== 'Found') return undefined;
    const path = this.getVariableAtPath(location.location.setId, location.location.path);
    if (path.kind !== 'Found' || path.variableId !== variableId) return undefined;
    return this.setShadow.get(location.location.setId)?.variables[variableId];
  }

  setVariable(
    setId: string,
    variableId: VariableId,
    variable: Variable & { readonly path: string },
  ):
    | { readonly ok: true }
    | VariablePathConflictFailure
    | { readonly ok: false; readonly reason: 'VariableLocationConflict' | 'StaleSource' | 'DestinationMissing' } {
    const preflight = this.preflightVariableWrite(setId, variableId, variable);
    if (!preflight.ok) return preflight;
    transact(this.ydoc, this.origin, () => {
      const ySet = this.ySets.get(setId);
      if (!ySet) return;
      let yVars = ySet.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
      if (!yVars) {
        yVars = new Y.Map<Y.Map<unknown>>();
        ySet.set(SET_VARIABLES, yVars);
      }
      const existing = yVars.get(variableId);
      if (existing) {
        patchVariableFields(existing, variable, variable.path);
      } else {
        yVars.set(variableId, this.buildVariableYMap(variable, variable.path));
      }
    });
    return { ok: true };
  }

  preflightVariableWrite(
    setId: string,
    variableId: VariableId,
    variable: Variable & { readonly path: string },
  ):
    | { readonly ok: true }
    | VariablePathConflictFailure
    | { readonly ok: false; readonly reason: 'VariableLocationConflict' | 'StaleSource' | 'DestinationMissing' } {
    if (!variable.path.trim()) return { ok: false, reason: 'StaleSource' };
    const located = this.getVariableLocation(variableId);
    if (located.kind === 'VariableLocationConflict') {
      return { ok: false, reason: 'VariableLocationConflict' };
    }
    if (located.kind === 'Found' && (
      located.location.setId !== setId || located.location.path !== variable.path
    )) {
      return { ok: false, reason: 'StaleSource' };
    }
    if (!this.ySets.has(setId)) return { ok: false, reason: 'DestinationMissing' };
    const path = this.getVariableAtPath(setId, variable.path);
    if (path.kind === 'VariablePathConflict') return pathConflictFailure(path.variableIds);
    if (path.kind === 'Found' && path.variableId !== variableId) {
      return pathConflictFailure([path.variableId]);
    }
    return { ok: true };
  }

  removeVariable(variableId: VariableId): VariableLocationResult | VariablePathResult {
    const location = this.getVariableLocation(variableId);
    if (location.kind !== 'Found') return location;
    const path = this.getVariableAtPath(location.location.setId, location.location.path);
    if (path.kind === 'VariablePathConflict') return path;
    transact(this.ydoc, this.origin, () => {
      const ySet = this.ySets.get(location.location.setId);
      const yVars = ySet?.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
      yVars?.delete(variableId);
    });
    return location;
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
  ): { ok: true } | VariablePathConflictFailure | { ok: false; reason: 'Missing' | 'VariableLocationConflict' | 'StaleSource' } {
    const preflight = this.preflightVariableRename(variableId, expectedPath, newPath);
    if (!preflight.ok) return preflight;
    const location = this.getVariableLocation(variableId);
    if (location.kind !== 'Found') return { ok: false, reason: 'StaleSource' };
    transact(this.ydoc, this.origin, () => {
      const ySet = this.ySets.get(location.location.setId);
      const yVars = ySet?.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
      if (!yVars) return;
      yVars.get(variableId)?.set(VAR_PATH, newPath);
    });
    return { ok: true };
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
  ): { readonly ok: true } | VariableBatchRenameFailure {
    if (moves.length === 0) return { ok: true };
    const yVariables = this.getVariableYMap(setId);
    if (!yVariables) return { ok: false, reason: 'DestinationMissing' };
    const sortedMoves = [...moves].sort((a, b) => compareStrings(a.variableId, b.variableId));
    const byId = new Map<VariableId, (typeof sortedMoves)[number]>();
    const byDestination = new Map<string, VariableId>();
    const records: Array<{ readonly record: Y.Map<unknown>; readonly newPath: string }> = [];

    for (const move of sortedMoves) {
      if (byId.has(move.variableId)) return { ok: false, reason: 'DuplicateVariable' };
      byId.set(move.variableId, move);
      const priorDestination = byDestination.get(move.newPath);
      if (priorDestination && priorDestination !== move.variableId) {
        return pathConflictFailure([priorDestination, move.variableId].sort(compareStrings));
      }
      byDestination.set(move.newPath, move.variableId);
    }

    for (const move of sortedMoves) {
      const location = this.getVariableLocation(move.variableId);
      if (location.kind === 'Missing') return { ok: false, reason: 'Missing' };
      if (location.kind === 'VariableLocationConflict') {
        return { ok: false, reason: 'VariableLocationConflict' };
      }
      if (location.location.setId !== setId || location.location.path !== move.expectedPath) {
        return { ok: false, reason: 'StaleSource' };
      }
      const source = this.getVariableAtPath(setId, move.expectedPath);
      if (source.kind === 'VariablePathConflict') {
        return pathConflictFailure(source.variableIds);
      }
      if (source.kind !== 'Found' || source.variableId !== move.variableId) {
        return { ok: false, reason: 'StaleSource' };
      }
      const destination = this.getVariableAtPath(setId, move.newPath);
      if (destination.kind === 'VariablePathConflict') {
        return pathConflictFailure(destination.variableIds);
      }
      if (destination.kind === 'Found' && destination.variableId !== move.variableId) {
        const occupantMove = byId.get(destination.variableId);
        if (!occupantMove || occupantMove.expectedPath !== move.newPath
          || occupantMove.newPath === occupantMove.expectedPath) {
          return pathConflictFailure([destination.variableId]);
        }
      }
      const record = yVariables.get(move.variableId);
      if (!record) return { ok: false, reason: 'StaleSource' };
      records.push({ record, newPath: move.newPath });
    }

    transact(this.ydoc, this.origin, () => {
      for (const { record, newPath } of records) record.set(VAR_PATH, newPath);
    });
    return { ok: true };
  }

  preflightVariableRename(
    variableId: VariableId,
    expectedPath: string,
    newPath: string,
  ): { ok: true } | VariablePathConflictFailure | { ok: false; reason: 'Missing' | 'VariableLocationConflict' | 'StaleSource' } {
    const location = this.getVariableLocation(variableId);
    if (location.kind === 'Missing') return { ok: false, reason: 'Missing' };
    if (location.kind === 'VariableLocationConflict') {
      return { ok: false, reason: 'VariableLocationConflict' };
    }
    const sourcePath = this.getVariableAtPath(location.location.setId, location.location.path);
    if (sourcePath.kind === 'VariablePathConflict') {
      return pathConflictFailure(sourcePath.variableIds);
    }
    if (location.location.path !== expectedPath) return { ok: false, reason: 'StaleSource' };
    if (expectedPath === newPath) return { ok: true };
    const destinationPath = this.getVariableAtPath(location.location.setId, newPath);
    if (destinationPath.kind === 'VariablePathConflict') {
      return pathConflictFailure(destinationPath.variableIds);
    }
    if (destinationPath.kind === 'Found' && destinationPath.variableId !== variableId) {
      return pathConflictFailure([destinationPath.variableId]);
    }
    return { ok: true };
  }

  moveVariable(input: {
    readonly variableId: VariableId;
    readonly expectedSource: VariableLocation;
    readonly destination: VariableLocation;
  }):
    | { readonly ok: true; readonly location: VariableLocation }
    | VariablePathConflictFailure
    | { readonly ok: false; readonly reason: 'Missing' | 'VariableLocationConflict' | 'StaleSource' | 'DestinationMissing' } {
    const located = this.getVariableLocation(input.variableId);
    if (located.kind === 'Missing') return { ok: false, reason: 'Missing' };
    if (located.kind === 'VariableLocationConflict') {
      return { ok: false, reason: 'VariableLocationConflict' };
    }
    const sourcePath = this.getVariableAtPath(located.location.setId, located.location.path);
    if (sourcePath.kind === 'VariablePathConflict') {
      return pathConflictFailure(sourcePath.variableIds);
    }
    if (!sameLocation(located.location, input.expectedSource)) {
      return { ok: false, reason: 'StaleSource' };
    }
    const sourceVariables = this.getVariableYMap(located.location.setId);
    const destinationVariables = this.getVariableYMap(input.destination.setId);
    if (!sourceVariables?.has(input.variableId)) return { ok: false, reason: 'StaleSource' };
    if (!destinationVariables) return { ok: false, reason: 'DestinationMissing' };
    const destinationPath = this.getVariableAtPath(
      input.destination.setId,
      input.destination.path,
    );
    if (destinationPath.kind === 'VariablePathConflict') {
      return pathConflictFailure(destinationPath.variableIds);
    }
    if (destinationPath.kind === 'Found' && destinationPath.variableId !== input.variableId) {
      return pathConflictFailure([destinationPath.variableId]);
    }

    const replacement = cloneYMap(sourceVariables.get(input.variableId)!);
    replacement.set(VAR_PATH, input.destination.path);
    transact(this.ydoc, this.origin, () => {
      sourceVariables.delete(input.variableId);
      destinationVariables.set(input.variableId, replacement);
    });
    return { ok: true, location: input.destination };
  }

  chooseVariableIdentity(
    variableId: VariableId,
    policy: VariableIdentityPolicy,
  ): VariableId {
    return policy === 'preserve' ? variableId : createVariableId();
  }

  duplicateVariableAsNew(input: {
    readonly variableId: VariableId;
    readonly destination: VariableLocation;
  }):
    | { readonly ok: true; readonly variableId: VariableId }
    | VariablePathConflictFailure
    | { readonly ok: false; readonly reason: 'Missing' | 'VariableLocationConflict' | 'DestinationMissing' } {
    const located = this.getVariableLocation(input.variableId);
    if (located.kind === 'Missing') return { ok: false, reason: 'Missing' };
    if (located.kind === 'VariableLocationConflict') {
      return { ok: false, reason: 'VariableLocationConflict' };
    }
    const sourcePath = this.getVariableAtPath(located.location.setId, located.location.path);
    if (sourcePath.kind === 'VariablePathConflict') {
      return pathConflictFailure(sourcePath.variableIds);
    }
    const source = this.getVariableYMap(located.location.setId)?.get(input.variableId);
    const destination = this.getVariableYMap(input.destination.setId);
    if (!source || !destination) return { ok: false, reason: 'DestinationMissing' };
    const destinationPath = this.getVariableAtPath(
      input.destination.setId,
      input.destination.path,
    );
    if (destinationPath.kind === 'VariablePathConflict') {
      return pathConflictFailure(destinationPath.variableIds);
    }
    if (destinationPath.kind === 'Found') {
      return pathConflictFailure([destinationPath.variableId]);
    }
    const variableId = this.chooseVariableIdentity(input.variableId, 'remap');
    const replacement = cloneYMap(source);
    replacement.set(VAR_PATH, input.destination.path);
    transact(this.ydoc, this.origin, () => destination.set(variableId, replacement));
    return { ok: true, variableId };
  }

  // --- Modes ---

  getVariableMode(id: string): VariableMode | undefined {
    return this.modeShadow.get(id);
  }

  getVariableModes(): ReadonlyMap<string, VariableMode> {
    return this.modeShadow;
  }

  addVariableMode(mode: VariableMode): void {
    transact(this.ydoc, this.origin, () => {
      if (this.yModes.has(mode.id)) return;
      const yMap = new Y.Map<unknown>();
      yMap.set(SYS_ID, mode.id);
      yMap.set(SYS_NAME, mode.name);
      yMap.set(SYS_VERSION, 1);
      yMap.set(MODE_GROUP, mode.group);
      yMap.set(MODE_SELECTED_SETS, [...mode.selectedSets]);
      this.yModes.set(mode.id, yMap);
    });
  }

  updateVariableMode(id: string, partial: Partial<Omit<VariableMode, 'id'>>): void {
    transact(this.ydoc, this.origin, () => {
      const yMap = this.yModes.get(id);
      if (!yMap) return;
      if (partial.name !== undefined) yMap.set(SYS_NAME, partial.name);
      if (partial.group !== undefined) yMap.set(MODE_GROUP, partial.group);
      if (partial.selectedSets !== undefined) {
        yMap.set(MODE_SELECTED_SETS, deepClone(partial.selectedSets));
      }
    });
  }

  removeVariableMode(id: string): void {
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

  addVariableCollection(collection: VariableCollection): void {
    transact(this.ydoc, this.origin, () => {
      if (this.yCollections.has(collection.id)) return;
      const yMap = new Y.Map<unknown>();
      yMap.set(SYS_ID, collection.id);
      yMap.set(SYS_NAME, collection.name);
      yMap.set(SYS_VERSION, 1);
      yMap.set(COLLECTION_MODE_IDS, [...collection.modeIds]);
      this.yCollections.set(collection.id, yMap);
    });
  }

  updateVariableCollection(id: string, partial: Partial<Omit<VariableCollection, 'id'>>): void {
    transact(this.ydoc, this.origin, () => {
      const yMap = this.yCollections.get(id);
      if (!yMap) return;
      if (partial.name !== undefined) yMap.set(SYS_NAME, partial.name);
      if (partial.modeIds !== undefined) {
        yMap.set(COLLECTION_MODE_IDS, [...partial.modeIds]);
      }
    });
  }

  removeVariableCollection(id: string): void {
    transact(this.ydoc, this.origin, () => {
      this.yCollections.delete(id);
      this.yActiveModes.delete(id);
    });
  }

  // --- Active modes (shared in Y.Doc) ---

  getActiveVariableModes(): ReadonlyMap<string, string> {
    const out = new Map<string, string>();
    this.yActiveModes.forEach((modeId, collectionId) => out.set(collectionId, modeId));
    return out;
  }

  setActiveVariableMode(collectionId: string, modeId: string): void {
    transact(this.ydoc, this.origin, () => {
      this.yActiveModes.set(collectionId, modeId);
      this.applySetStatusesFromActiveModes();
    });
  }

  clearActiveVariableMode(collectionId: string): void {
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
    for (const id of this.setShadow.keys()) next.set(id, 'disabled');
    this.yActiveModes.forEach((modeId) => {
      const mode = this.modeShadow.get(modeId);
      if (!mode) return;
      for (const cfg of mode.selectedSets) next.set(cfg.setId, cfg.status);
    });
    this.writeSetStatuses(next);
  }

  // --- Resolver views ---

  getFlatContext(): ReadonlyMap<string, Variable> {
    if (this.flatContext) return this.flatContext;
    return this.rebuildCaches().flatContext;
  }

  getEnabledPaths(): ReadonlySet<string> {
    if (this.enabledPaths) return this.enabledPaths;
    return this.rebuildCaches().enabledPaths;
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
    for (const id of this.setShadow.keys()) effectiveStatuses.set(id, 'disabled');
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
      const set = this.setShadow.get(setId);
      if (!set) continue;
      for (const variable of Object.values(set.variables)) {
        if (!this.isVariableResolvable(variable)) continue;
        const path = variable.path ?? variable.name;
        context.set(path, variable);
        if (status === 'enabled') enabled.add(path);
        else enabled.delete(path);
      }
    }
    return { flatContext: context, enabledPaths: enabled };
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

  private lastSetIndex(): string | null {
    const entries = sortedEntriesBySysIndex(this.ySets);
    const last = entries[entries.length - 1];
    return last ? (last[1].get(SYS_INDEX) as string | undefined) ?? null : null;
  }

  private buildVariableYMap(variable: Variable, path: string): Y.Map<unknown> {
    const yVar = new Y.Map<unknown>();
    yVar.set(VAR_PATH, path);
    yVar.set(VAR_TYPE, variable.type);
    if (variable.description !== undefined) yVar.set(VAR_DESCRIPTION, variable.description);
    if (variable.scopes !== undefined) yVar.set(VAR_SCOPES, [...variable.scopes]);
    yVar.set(VAR_VALUE, deepClone(variable.value));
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
    const changedSetIds = new Set<string>();
    for (const event of events) {
      if (event.target === this.ySets) {
        for (const [key, change] of event.changes.keys) {
          if (change.action === 'delete') this.setShadow.delete(key);
          else changedSetIds.add(key);
        }
      } else {
        const setId = String(event.path[0]);
        changedSetIds.add(setId);
      }
    }
    for (const setId of changedSetIds) {
      const ySet = this.ySets.get(setId);
      if (ySet) this.setShadow.set(setId, rebuildSetShadow(ySet));
    }
    this.rebuildLocationIndex();
    // `observeDeep` fires for both set-level changes (add/remove, sys:index)
    // and variable-level changes. Invalidate set-order + caches on every tick.
    this.setOrderCache = null;
    this.invalidateCache();
    this.bumpAndNotify();
  }

  private onModesChanged(): void {
    this.modeShadow.clear();
    this.yModes.forEach((yMap, id) => this.modeShadow.set(id, rebuildModeShadow(yMap)));
    this.invalidateCache();
    this.bumpAndNotify();
  }

  private onCollectionsChanged(): void {
    this.collectionShadow.clear();
    this.yCollections.forEach((yMap, id) => this.collectionShadow.set(id, rebuildCollectionShadow(yMap)));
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
  }

  private rebuildCaches(): { flatContext: Map<string, Variable>; enabledPaths: Set<string> } {
    const context = new Map<string, Variable>();
    const enabled = new Set<string>();
    for (const setId of this.getSetOrder()) {
      const status = this.getSetStatus(setId);
      if (status === 'disabled') continue;
      const set = this.setShadow.get(setId);
      if (!set) continue;
      for (const variable of Object.values(set.variables)) {
        if (!this.isVariableResolvable(variable)) continue;
        const path = variable.path ?? variable.name;
        context.set(path, variable);
        if (status === 'enabled') enabled.add(path);
        else enabled.delete(path);
      }
    }
    this.flatContext = context;
    this.enabledPaths = enabled;
    return { flatContext: context, enabledPaths: enabled };
  }

  private bumpAndNotify(): void {
    this.versionCounter++;
    for (const cb of [...this.listeners]) cb();
  }

  private getVariableYMap(setId: string): Y.Map<Y.Map<unknown>> | undefined {
    return this.ySets.get(setId)?.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
  }

  private rebuildLocationIndex(): void {
    const next = new Map<VariableId, VariableLocation[]>();
    const nextPaths = new Map<string, Map<string, VariableId[]>>();
    for (const [setId, set] of this.setShadow) {
      for (const [rawId, variable] of Object.entries(set.variables)) {
        const variableId = parseVariableId(rawId);
        const path = variable.path;
        if (typeof path !== 'string') {
          throw new Error(`VariableStore rejected legacy path-keyed variable shape at ${setId}/${rawId}`);
        }
        const locations = next.get(variableId) ?? [];
        locations.push({ setId, path });
        next.set(variableId, locations);
        const paths = nextPaths.get(setId) ?? new Map<string, VariableId[]>();
        const variableIds = paths.get(path) ?? [];
        variableIds.push(variableId);
        paths.set(path, variableIds);
        nextPaths.set(setId, paths);
      }
    }
    this.locationsByVariableId.clear();
    for (const [variableId, locations] of next) {
      locations.sort(compareLocations);
      this.locationsByVariableId.set(variableId, Object.freeze([...locations]));
    }
    this.variableIdsBySetAndPath.clear();
    for (const [setId, paths] of nextPaths) {
      const frozenPaths = new Map<string, readonly VariableId[]>();
      for (const [path, variableIds] of paths) {
        variableIds.sort(compareStrings);
        frozenPaths.set(path, Object.freeze([...variableIds]));
      }
      this.variableIdsBySetAndPath.set(setId, frozenPaths);
    }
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

function cloneYMap(src: Y.Map<unknown>): Y.Map<unknown> {
  const dst = new Y.Map<unknown>();
  src.forEach((v, k) => dst.set(k, v));
  return dst;
}

/**
 * Patch an existing variable Y.Map in place — only writes fields whose
 * incoming value differs from the current one. Preserves CRDT history on
 * unchanged fields and avoids bumping the Y.Map version for no-op edits.
 */
function patchVariableFields(yMap: Y.Map<unknown>, v: Variable, path: string): void {
  if (yMap.get(VAR_PATH) !== path) yMap.set(VAR_PATH, path);
  if (yMap.get(VAR_TYPE) !== v.type) yMap.set(VAR_TYPE, v.type);
  if (!shallowEqual(yMap.get(VAR_VALUE), v.value)) {
    yMap.set(VAR_VALUE, deepClone(v.value));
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

function compareLocations(left: VariableLocation, right: VariableLocation): number {
  return compareStrings(left.setId, right.setId) || compareStrings(left.path, right.path);
}

function sameLocation(left: VariableLocation, right: VariableLocation): boolean {
  return left.setId === right.setId && left.path === right.path;
}

function pathConflictFailure(
  conflictingIds: readonly VariableId[],
): VariablePathConflictFailure {
  return { ok: false, reason: 'VariablePathConflict', conflictingIds };
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
