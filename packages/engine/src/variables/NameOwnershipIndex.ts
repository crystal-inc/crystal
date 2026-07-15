import type {
  VariableCollection,
  VariableId,
  VariableLocation,
  MaterializedVariableSet,
  VariableMode,
} from './types';
import type { VariableNameConflictState } from './conflicts';
import { compareCodeUnits } from './ordering';
import { deepFreezePersistedData } from './persistedVariable';
import {
  persistentOrderedMapFrom,
  type PersistentOrderedMap,
} from '../collections/PersistentOrderedMap';

export type NameOwnershipDomain = 'sets' | 'modes' | 'collections';
export interface NameOwnershipRebuildStats {
  readonly variablesVisited: number;
}

export interface SetOwnershipSource {
  readonly name: string;
  readonly variables: ReadonlyMap<VariableId, string>;
}

export type SetOwnershipChange =
  | {
      readonly kind: 'add';
      readonly setId: string;
      readonly name: string;
      readonly variables: ReadonlyMap<VariableId, string>;
    }
  | { readonly kind: 'remove'; readonly setId: string }
  | { readonly kind: 'name'; readonly setId: string; readonly name: string }
  | {
      readonly kind: 'variable';
      readonly setId: string;
      readonly variableId: VariableId;
      readonly previousPath?: string;
      readonly path?: string;
    };

export interface NameOwnershipDeltaStats {
  readonly variablesVisited: number;
  readonly pathBucketsVisited: number;
  readonly entityNameBucketsVisited: number;
  readonly conflictBucketsVisited: number;
}

export interface ModeOwnershipChange {
  readonly id: string;
  readonly previous?: VariableMode;
  readonly mode?: VariableMode;
}

export interface CollectionOwnershipChange {
  readonly id: string;
  readonly previous?: VariableCollection;
  readonly collection?: VariableCollection;
}

interface MutableSetEntry {
  name: string;
  readonly variables: Map<VariableId, string>;
}

/** One store-owned ownership source for identity, names, paths, and conflicts. */
export class NameOwnershipIndex {
  private readonly onRebuild:
    | ((domain: NameOwnershipDomain, stats: NameOwnershipRebuildStats) => void)
    | undefined;
  private readonly locations = new Map<VariableId, readonly VariableLocation[]>();
  private readonly paths = new Map<string, Map<string, readonly VariableId[]>>();
  private readonly setNames = new Map<string, readonly string[]>();
  private readonly collectionNames = new Map<string, readonly string[]>();
  private readonly modeNames = new Map<string, readonly string[]>();
  private readonly setEntries = new Map<string, MutableSetEntry>();
  private readonly modeEntries = new Map<
    string,
    { readonly group: string; readonly name: string }
  >();
  private readonly collectionEntries = new Map<string, { readonly name: string }>();

  private readonly variableConflictRecords = new Map<string, VariableNameConflictState>();
  private readonly setConflictRecords = new Map<string, VariableNameConflictState>();
  private readonly collectionConflictRecords = new Map<string, VariableNameConflictState>();
  private readonly modeConflictRecords = new Map<string, VariableNameConflictState>();
  private locationSnapshot: PersistentOrderedMap<VariableId, readonly VariableLocation[]> | null =
    null;
  private pathSnapshot: PersistentOrderedMap<
    string,
    ReadonlyMap<string, readonly VariableId[]>
  > | null = null;
  private conflicts: readonly VariableNameConflictState[] = Object.freeze([]);
  private conflictsDirty = true;

  constructor(onRebuild?: (domain: NameOwnershipDomain, stats: NameOwnershipRebuildStats) => void) {
    this.onRebuild = onRebuild;
  }

  /** Rebuild the canonical projector from immutable public snapshots. */
  rebuildSets(
    sets: ReadonlyMap<string, MaterializedVariableSet>,
    changedSetIds?: ReadonlySet<string>,
  ): void {
    if (!changedSetIds) {
      const sources = new Map<string, SetOwnershipSource>();
      for (const [setId, set] of sets) {
        const variables = new Map<VariableId, string>();
        for (const [variableId, variable] of set.variables) {
          variables.set(variableId, variable.path!);
        }
        sources.set(setId, { name: set.name, variables });
      }
      this.rebuildSetEntries(sources);
      return;
    }

    const changes: SetOwnershipChange[] = [];
    for (const setId of changedSetIds) {
      if (this.setEntries.has(setId)) changes.push({ kind: 'remove', setId });
      const set = sets.get(setId);
      if (!set) continue;
      const variables = new Map<VariableId, string>();
      for (const [variableId, variable] of set.variables) {
        variables.set(variableId, variable.path!);
      }
      changes.push({ kind: 'add', setId, name: set.name, variables });
    }
    this.applySetChanges(changes);
  }

  rebuildSetEntries(sets: ReadonlyMap<string, SetOwnershipSource>): void {
    this.locations.clear();
    this.paths.clear();
    this.setNames.clear();
    this.setEntries.clear();
    this.variableConflictRecords.clear();
    this.setConflictRecords.clear();

    let variablesVisited = 0;
    const setNameOwners = new Map<string, string[]>();
    const locationOwners = new Map<VariableId, VariableLocation[]>();
    for (const [setId, source] of sets) {
      append(setNameOwners, source.name, setId);
      const entry: MutableSetEntry = {
        name: source.name,
        variables: new Map(),
      };
      this.setEntries.set(setId, entry);
      const byPath = new Map<string, VariableId[]>();
      for (const [variableId, path] of source.variables) {
        variablesVisited += 1;
        entry.variables.set(variableId, path);
        append(byPath, path, variableId);
        append(locationOwners, variableId, deepFreezePersistedData({ setId, path }));
      }
      const frozenPaths = new Map<string, readonly VariableId[]>();
      for (const [path, owners] of byPath) frozenPaths.set(path, freezeSorted(owners));
      this.paths.set(setId, frozenPaths);
    }
    replaceOwners(this.setNames, setNameOwners);
    for (const [variableId, locations] of locationOwners) {
      locations.sort(compareLocations);
      this.locations.set(variableId, Object.freeze(locations));
    }
    for (const [setId, byPath] of this.paths) {
      for (const path of byPath.keys()) {
        this.refreshVariableConflict(setId, path);
      }
    }
    for (const name of this.setNames.keys()) this.refreshSetConflict(name);
    this.conflictsDirty = true;
    this.locationSnapshot = null;
    this.pathSnapshot = null;
    this.onRebuild?.('sets', { variablesVisited });
  }

  applySetChanges(changes: readonly SetOwnershipChange[]): NameOwnershipDeltaStats {
    let variablesVisited = 0;
    let pathBucketsVisited = 0;
    let entityNameBucketsVisited = 0;
    let conflictBucketsVisited = 0;

    for (const change of changes) {
      if (change.kind === 'remove') {
        const previous = this.setEntries.get(change.setId);
        if (!previous) continue;
        removeOwner(this.setNames, previous.name, change.setId);
        entityNameBucketsVisited += 1;
        this.refreshSetConflict(previous.name);
        conflictBucketsVisited += 1;
        variablesVisited += previous.variables.size;
        const variableIds = new Set(previous.variables.keys());
        for (const variableId of variableIds) {
          const remaining = (this.locations.get(variableId) ?? EMPTY_ARRAY).filter(
            (location) => location.setId !== change.setId,
          );
          if (remaining.length === 0) this.locations.delete(variableId);
          else this.locations.set(variableId, Object.freeze(remaining));
        }
        const previousPaths = this.paths.get(change.setId);
        this.paths.delete(change.setId);
        for (const path of previousPaths?.keys() ?? []) {
          pathBucketsVisited += 1;
          this.refreshVariableConflict(change.setId, path);
          conflictBucketsVisited += 1;
        }
        this.setEntries.delete(change.setId);
        continue;
      }

      if (change.kind === 'add') {
        const existing = this.setEntries.get(change.setId);
        if (existing) {
          const nested = this.applySetChanges([{ kind: 'remove', setId: change.setId }]);
          variablesVisited += nested.variablesVisited;
          pathBucketsVisited += nested.pathBucketsVisited;
          entityNameBucketsVisited += nested.entityNameBucketsVisited;
          conflictBucketsVisited += nested.conflictBucketsVisited;
        }
        addOwner(this.setNames, change.name, change.setId);
        entityNameBucketsVisited += 1;
        this.refreshSetConflict(change.name);
        conflictBucketsVisited += 1;
        const entry: MutableSetEntry = {
          name: change.name,
          variables: new Map(),
        };
        this.setEntries.set(change.setId, entry);
        const byPath = new Map<string, VariableId[]>();
        const newLocations = new Map<VariableId, VariableLocation[]>();
        for (const [variableId, path] of change.variables) {
          variablesVisited += 1;
          entry.variables.set(variableId, path);
          append(byPath, path, variableId);
          append(newLocations, variableId, deepFreezePersistedData({ setId: change.setId, path }));
        }
        const frozenPaths = new Map<string, readonly VariableId[]>();
        for (const [path, owners] of byPath) frozenPaths.set(path, freezeSorted(owners));
        this.paths.set(change.setId, frozenPaths);
        for (const [variableId, locations] of newLocations) {
          const combined = [...(this.locations.get(variableId) ?? EMPTY_ARRAY), ...locations];
          combined.sort(compareLocations);
          this.locations.set(variableId, Object.freeze(combined));
        }
        for (const path of frozenPaths.keys()) {
          pathBucketsVisited += 1;
          this.refreshVariableConflict(change.setId, path);
          conflictBucketsVisited += 1;
        }
        continue;
      }

      const entry = this.setEntries.get(change.setId);
      if (!entry) continue;
      if (change.kind === 'name') {
        if (entry.name === change.name) continue;
        const previousName = entry.name;
        removeOwner(this.setNames, previousName, change.setId);
        addOwner(this.setNames, change.name, change.setId);
        entry.name = change.name;
        entityNameBucketsVisited += 2;
        this.refreshSetConflict(previousName);
        this.refreshSetConflict(change.name);
        conflictBucketsVisited += 2;
        continue;
      }

      if (change.previousPath !== undefined) {
        entry.variables.delete(change.variableId);
        this.removeVariableOwnership(change.setId, change.variableId, change.previousPath);
        pathBucketsVisited += 1;
        this.refreshVariableConflict(change.setId, change.previousPath);
        conflictBucketsVisited += 1;
      }
      if (change.path !== undefined) {
        entry.variables.set(change.variableId, change.path);
        this.addVariableOwnership(change.setId, change.variableId, change.path);
        pathBucketsVisited += 1;
        this.refreshVariableConflict(change.setId, change.path);
        conflictBucketsVisited += 1;
      }
      variablesVisited += 1;
    }

    this.conflictsDirty = true;
    this.locationSnapshot = null;
    this.pathSnapshot = null;
    this.onRebuild?.('sets', { variablesVisited });
    return {
      variablesVisited,
      pathBucketsVisited,
      entityNameBucketsVisited,
      conflictBucketsVisited,
    };
  }

  rebuildModes(modes: ReadonlyMap<string, VariableMode>): void {
    const owners = new Map<string, string[]>();
    const contexts = new Map<string, { group: string; name: string }>();
    this.modeEntries.clear();
    this.modeConflictRecords.clear();
    for (const mode of modes.values()) {
      const key = framedPair(mode.group, mode.name);
      append(owners, key, mode.id);
      contexts.set(key, { group: mode.group, name: mode.name });
      this.modeEntries.set(mode.id, { group: mode.group, name: mode.name });
    }
    replaceOwners(this.modeNames, owners);
    for (const [key, ids] of this.modeNames) {
      if (ids.length < 2) continue;
      const context = contexts.get(key)!;
      this.modeConflictRecords.set(
        key,
        deepFreezePersistedData({
          kind: 'VariableModeNameConflict' as const,
          ...context,
          conflictingIds: ids,
        }),
      );
    }
    this.conflictsDirty = true;
    this.onRebuild?.('modes', { variablesVisited: 0 });
  }

  rebuildCollections(collections: ReadonlyMap<string, VariableCollection>): void {
    const owners = new Map<string, string[]>();
    this.collectionEntries.clear();
    this.collectionConflictRecords.clear();
    for (const collection of collections.values()) {
      append(owners, collection.name, collection.id);
      this.collectionEntries.set(collection.id, { name: collection.name });
    }
    replaceOwners(this.collectionNames, owners);
    for (const name of this.collectionNames.keys()) this.refreshCollectionConflict(name);
    this.conflictsDirty = true;
    this.onRebuild?.('collections', { variablesVisited: 0 });
  }

  applyModeChanges(changes: readonly ModeOwnershipChange[]): void {
    for (const change of changes) {
      const previous = change.previous ?? this.modeEntries.get(change.id);
      if (previous) {
        const key = framedPair(previous.group, previous.name);
        removeOwner(this.modeNames, key, change.id);
        this.refreshModeConflict(previous.group, previous.name);
        this.modeEntries.delete(change.id);
      }
      if (change.mode) {
        const key = framedPair(change.mode.group, change.mode.name);
        addOwner(this.modeNames, key, change.id);
        this.modeEntries.set(change.id, {
          group: change.mode.group,
          name: change.mode.name,
        });
        this.refreshModeConflict(change.mode.group, change.mode.name);
      }
    }
    this.conflictsDirty = true;
    this.onRebuild?.('modes', { variablesVisited: 0 });
  }

  applyCollectionChanges(changes: readonly CollectionOwnershipChange[]): void {
    for (const change of changes) {
      const previous = change.previous ?? this.collectionEntries.get(change.id);
      if (previous) {
        removeOwner(this.collectionNames, previous.name, change.id);
        this.refreshCollectionConflict(previous.name);
        this.collectionEntries.delete(change.id);
      }
      if (change.collection) {
        addOwner(this.collectionNames, change.collection.name, change.id);
        this.collectionEntries.set(change.id, { name: change.collection.name });
        this.refreshCollectionConflict(change.collection.name);
      }
    }
    this.conflictsDirty = true;
    this.onRebuild?.('collections', { variablesVisited: 0 });
  }

  getLocations(variableId: VariableId): readonly VariableLocation[] {
    return this.locations.get(variableId) ?? EMPTY_ARRAY;
  }

  getPathOwners(setId: string, path: string): readonly VariableId[] {
    return this.paths.get(setId)?.get(path) ?? EMPTY_ARRAY;
  }

  getSetNameOwners(name: string): readonly string[] {
    return this.setNames.get(name) ?? EMPTY_ARRAY;
  }
  getCollectionNameOwners(name: string): readonly string[] {
    return this.collectionNames.get(name) ?? EMPTY_ARRAY;
  }
  getModeNameOwners(group: string, name: string): readonly string[] {
    return this.modeNames.get(framedPair(group, name)) ?? EMPTY_ARRAY;
  }
  getConflicts(): readonly VariableNameConflictState[] {
    if (this.conflictsDirty) {
      this.conflicts = freezeConflicts([
        ...this.variableConflictRecords.values(),
        ...this.setConflictRecords.values(),
        ...this.collectionConflictRecords.values(),
        ...this.modeConflictRecords.values(),
      ]);
      this.conflictsDirty = false;
    }
    return this.conflicts;
  }
  getLocationIndex(): ReadonlyMap<VariableId, readonly VariableLocation[]> {
    if (!this.locationSnapshot) {
      this.locationSnapshot = persistentOrderedMapFrom(this.locations);
    }
    return this.locationSnapshot;
  }
  getPathIndex(): ReadonlyMap<string, ReadonlyMap<string, readonly VariableId[]>> {
    if (!this.pathSnapshot) {
      this.pathSnapshot = persistentOrderedMapFrom(
        [...this.paths].map(([setId, paths]) => [setId, persistentOrderedMapFrom(paths)] as const),
      );
    }
    return this.pathSnapshot;
  }
  variableIds(): IterableIterator<VariableId> {
    return this.locations.keys();
  }

  private ensurePathMap(setId: string): Map<string, readonly VariableId[]> {
    let byPath = this.paths.get(setId);
    if (!byPath) {
      byPath = new Map();
      this.paths.set(setId, byPath);
    }
    return byPath;
  }

  private addVariableOwnership(setId: string, variableId: VariableId, path: string): void {
    const byPath = this.ensurePathMap(setId);
    addOwner(byPath, path, variableId);
    const location = deepFreezePersistedData({ setId, path });
    const ownedLocations = [...(this.locations.get(variableId) ?? EMPTY_ARRAY), location];
    ownedLocations.sort(compareLocations);
    this.locations.set(variableId, Object.freeze(ownedLocations));
  }

  private removeVariableOwnership(setId: string, variableId: VariableId, path: string): void {
    const byPath = this.paths.get(setId);
    if (byPath) removeOwner(byPath, path, variableId);
    const remaining = (this.locations.get(variableId) ?? EMPTY_ARRAY).filter(
      (location) => location.setId !== setId || location.path !== path,
    );
    if (remaining.length === 0) this.locations.delete(variableId);
    else this.locations.set(variableId, Object.freeze(remaining));
  }

  private refreshVariableConflict(setId: string, path: string): void {
    const key = framedPair(setId, path);
    const conflictingIds = this.paths.get(setId)?.get(path) ?? EMPTY_ARRAY;
    if (conflictingIds.length < 2) {
      this.variableConflictRecords.delete(key);
      return;
    }
    this.variableConflictRecords.set(
      key,
      deepFreezePersistedData({
        kind: 'VariableNameConflict' as const,
        setId,
        path,
        conflictingIds,
      }),
    );
  }

  private refreshSetConflict(name: string): void {
    const conflictingIds = this.setNames.get(name) ?? EMPTY_ARRAY;
    if (conflictingIds.length < 2) {
      this.setConflictRecords.delete(name);
      return;
    }
    this.setConflictRecords.set(
      name,
      deepFreezePersistedData({
        kind: 'VariableSetNameConflict' as const,
        name,
        conflictingIds,
      }),
    );
  }

  private refreshCollectionConflict(name: string): void {
    const conflictingIds = this.collectionNames.get(name) ?? EMPTY_ARRAY;
    if (conflictingIds.length < 2) {
      this.collectionConflictRecords.delete(name);
      return;
    }
    this.collectionConflictRecords.set(
      name,
      deepFreezePersistedData({
        kind: 'VariableCollectionNameConflict' as const,
        name,
        conflictingIds,
      }),
    );
  }

  private refreshModeConflict(group: string, name: string): void {
    const key = framedPair(group, name);
    const conflictingIds = this.modeNames.get(key) ?? EMPTY_ARRAY;
    if (conflictingIds.length < 2) {
      this.modeConflictRecords.delete(key);
      return;
    }
    this.modeConflictRecords.set(
      key,
      deepFreezePersistedData({
        kind: 'VariableModeNameConflict' as const,
        group,
        name,
        conflictingIds,
      }),
    );
  }
}

const EMPTY_ARRAY: readonly never[] = Object.freeze([]);

function append<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const values = map.get(key) ?? [];
  values.push(value);
  map.set(key, values);
}

function addOwner<K, V extends string>(map: Map<K, readonly V[]>, key: K, value: V): void {
  map.set(key, freezeSorted([...(map.get(key) ?? []), value]));
}

function removeOwner<K, V extends string>(map: Map<K, readonly V[]>, key: K, value: V): void {
  const remaining = (map.get(key) ?? []).filter((candidate) => candidate !== value);
  if (remaining.length === 0) map.delete(key);
  else map.set(key, freezeSorted(remaining));
}

function replaceOwners<K, V extends string>(
  target: Map<K, readonly V[]>,
  source: Map<K, V[]>,
): void {
  target.clear();
  for (const [key, values] of source) target.set(key, freezeSorted(values));
}

function freezeSorted<T extends string>(values: readonly T[]): readonly T[] {
  return Object.freeze([...values].sort(compareCodeUnits));
}

function freezeConflicts(
  conflicts: VariableNameConflictState[],
): readonly VariableNameConflictState[] {
  conflicts.sort(compareConflicts);
  return Object.freeze(conflicts);
}

function compareConflicts(
  left: VariableNameConflictState,
  right: VariableNameConflictState,
): number {
  const kind = compareCodeUnits(left.kind, right.kind);
  if (kind !== 0) return kind;
  switch (left.kind) {
    case 'VariableNameConflict': {
      const narrowed = right as Extract<
        VariableNameConflictState,
        { kind: 'VariableNameConflict' }
      >;
      return (
        compareCodeUnits(left.setId, narrowed.setId) || compareCodeUnits(left.path, narrowed.path)
      );
    }
    case 'VariableModeNameConflict': {
      const narrowed = right as Extract<
        VariableNameConflictState,
        { kind: 'VariableModeNameConflict' }
      >;
      return (
        compareCodeUnits(left.group, narrowed.group) || compareCodeUnits(left.name, narrowed.name)
      );
    }
    case 'VariableSetNameConflict':
    case 'VariableCollectionNameConflict':
      return compareCodeUnits(left.name, (right as typeof left).name);
  }
}

function framedPair(left: string, right: string): string {
  return `${left.length}:${left}${right.length}:${right}`;
}

function compareLocations(left: VariableLocation, right: VariableLocation): number {
  return compareCodeUnits(left.setId, right.setId) || compareCodeUnits(left.path, right.path);
}
