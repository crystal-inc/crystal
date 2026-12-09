import type {
  TokenThemeGroup,
  TokenId,
  TokenLocation,
  MaterializedTokenSet,
  TokenTheme,
} from './types';
import { deepFreeze } from '@repo/shared';
import type { TokenNameConflictState } from './conflicts';
import { compareCodeUnits } from './ordering';
import { UNGROUPED_TOKEN_THEME_GROUP_ID } from './ungroupedThemes';
import {
  persistentOrderedMapFrom,
  type PersistentOrderedMap,
} from '../collections/PersistentOrderedMap';

export type NameOwnershipDomain = 'sets' | 'themes' | 'themeGroups';
export interface NameOwnershipRebuildStats {
  readonly tokensVisited: number;
}

export interface SetOwnershipSource {
  readonly name: string;
  readonly tokens: ReadonlyMap<TokenId, string>;
}

export type SetOwnershipChange =
  | {
      readonly kind: 'add';
      readonly setId: string;
      readonly name: string;
      readonly tokens: ReadonlyMap<TokenId, string>;
    }
  | { readonly kind: 'remove'; readonly setId: string }
  | { readonly kind: 'name'; readonly setId: string; readonly name: string }
  | {
      readonly kind: 'token';
      readonly setId: string;
      readonly tokenId: TokenId;
      readonly previousPath?: string;
      readonly path?: string;
    };

export interface NameOwnershipDeltaStats {
  readonly tokensVisited: number;
  readonly pathBucketsVisited: number;
  readonly entityNameBucketsVisited: number;
  readonly conflictBucketsVisited: number;
}

export interface TokenThemeOwnershipChange {
  readonly id: string;
  readonly previous?: TokenTheme;
  readonly tokenTheme?: TokenTheme;
}

export interface TokenThemeGroupOwnershipChange {
  readonly id: string;
  readonly previous?: TokenThemeGroup;
  readonly tokenThemeGroup?: TokenThemeGroup;
}

interface MutableSetEntry {
  name: string;
  readonly tokens: Map<TokenId, string>;
}

/** One store-owned ownership source for identity, names, paths, and conflicts. */
export class NameOwnershipIndex {
  private readonly onRebuild:
    | ((domain: NameOwnershipDomain, stats: NameOwnershipRebuildStats) => void)
    | undefined;
  private readonly locations = new Map<TokenId, readonly TokenLocation[]>();
  private readonly paths = new Map<string, Map<string, readonly TokenId[]>>();
  private readonly setNames = new Map<string, readonly string[]>();
  private readonly tokenThemeGroupNames = new Map<string, readonly string[]>();
  private readonly tokenThemeNames = new Map<string, readonly string[]>();
  private readonly setEntries = new Map<string, MutableSetEntry>();
  private readonly tokenThemeEntries = new Map<
    string,
    { readonly groupId: string; readonly name: string }
  >();
  private readonly tokenThemeGroupEntries = new Map<
    string,
    { readonly name: string }
  >();

  private readonly tokenConflictRecords = new Map<
    string,
    TokenNameConflictState
  >();
  private readonly setConflictRecords = new Map<
    string,
    TokenNameConflictState
  >();
  private readonly tokenThemeGroupConflictRecords = new Map<
    string,
    TokenNameConflictState
  >();
  private readonly tokenThemeConflictRecords = new Map<
    string,
    TokenNameConflictState
  >();
  private locationSnapshot: PersistentOrderedMap<
    TokenId,
    readonly TokenLocation[]
  > | null = null;
  private pathSnapshot: PersistentOrderedMap<
    string,
    ReadonlyMap<string, readonly TokenId[]>
  > | null = null;
  private conflicts: readonly TokenNameConflictState[] = Object.freeze([]);
  private conflictsDirty = true;

  constructor(
    onRebuild?: (
      domain: NameOwnershipDomain,
      stats: NameOwnershipRebuildStats,
    ) => void,
  ) {
    this.onRebuild = onRebuild;
  }

  /** Rebuild the canonical projector from immutable public snapshots. */
  rebuildSets(
    sets: ReadonlyMap<string, MaterializedTokenSet>,
    changedSetIds?: ReadonlySet<string>,
  ): void {
    if (!changedSetIds) {
      const sources = new Map<string, SetOwnershipSource>();
      for (const [setId, set] of sets) {
        const tokens = new Map<TokenId, string>();
        for (const [tokenId, token] of set.tokens) {
          tokens.set(tokenId, token.path!);
        }
        sources.set(setId, { name: set.name, tokens });
      }
      this.rebuildSetEntries(sources);
      return;
    }

    const changes: SetOwnershipChange[] = [];
    for (const setId of changedSetIds) {
      if (this.setEntries.has(setId)) changes.push({ kind: 'remove', setId });
      const set = sets.get(setId);
      if (!set) continue;
      const tokens = new Map<TokenId, string>();
      for (const [tokenId, token] of set.tokens) {
        tokens.set(tokenId, token.path!);
      }
      changes.push({ kind: 'add', setId, name: set.name, tokens });
    }
    this.applySetChanges(changes);
  }

  rebuildSetEntries(sets: ReadonlyMap<string, SetOwnershipSource>): void {
    this.locations.clear();
    this.paths.clear();
    this.setNames.clear();
    this.setEntries.clear();
    this.tokenConflictRecords.clear();
    this.setConflictRecords.clear();

    let tokensVisited = 0;
    const setNameOwners = new Map<string, string[]>();
    const locationOwners = new Map<TokenId, TokenLocation[]>();
    for (const [setId, source] of sets) {
      append(setNameOwners, source.name, setId);
      const entry: MutableSetEntry = {
        name: source.name,
        tokens: new Map(),
      };
      this.setEntries.set(setId, entry);
      const byPath = new Map<string, TokenId[]>();
      for (const [tokenId, path] of source.tokens) {
        tokensVisited += 1;
        entry.tokens.set(tokenId, path);
        append(byPath, path, tokenId);
        append(locationOwners, tokenId, deepFreeze({ setId, path }));
      }
      const frozenPaths = new Map<string, readonly TokenId[]>();
      for (const [path, owners] of byPath)
        frozenPaths.set(path, freezeSorted(owners));
      this.paths.set(setId, frozenPaths);
    }
    replaceOwners(this.setNames, setNameOwners);
    for (const [tokenId, locations] of locationOwners) {
      locations.sort(compareLocations);
      this.locations.set(tokenId, Object.freeze(locations));
    }
    for (const [setId, byPath] of this.paths) {
      for (const path of byPath.keys()) {
        this.refreshTokenConflict(setId, path);
      }
    }
    for (const name of this.setNames.keys()) this.refreshSetConflict(name);
    this.conflictsDirty = true;
    this.locationSnapshot = null;
    this.pathSnapshot = null;
    this.onRebuild?.('sets', { tokensVisited });
  }

  applySetChanges(
    changes: readonly SetOwnershipChange[],
  ): NameOwnershipDeltaStats {
    let tokensVisited = 0;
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
        tokensVisited += previous.tokens.size;
        const tokenIds = new Set(previous.tokens.keys());
        for (const tokenId of tokenIds) {
          const remaining = (this.locations.get(tokenId) ?? EMPTY_ARRAY).filter(
            (location) => location.setId !== change.setId,
          );
          if (remaining.length === 0) this.locations.delete(tokenId);
          else this.locations.set(tokenId, Object.freeze(remaining));
        }
        const previousPaths = this.paths.get(change.setId);
        this.paths.delete(change.setId);
        for (const path of previousPaths?.keys() ?? []) {
          pathBucketsVisited += 1;
          this.refreshTokenConflict(change.setId, path);
          conflictBucketsVisited += 1;
        }
        this.setEntries.delete(change.setId);
        continue;
      }

      if (change.kind === 'add') {
        const existing = this.setEntries.get(change.setId);
        if (existing) {
          const nested = this.applySetChanges([
            { kind: 'remove', setId: change.setId },
          ]);
          tokensVisited += nested.tokensVisited;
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
          tokens: new Map(),
        };
        this.setEntries.set(change.setId, entry);
        const byPath = new Map<string, TokenId[]>();
        const newLocations = new Map<TokenId, TokenLocation[]>();
        for (const [tokenId, path] of change.tokens) {
          tokensVisited += 1;
          entry.tokens.set(tokenId, path);
          append(byPath, path, tokenId);
          append(
            newLocations,
            tokenId,
            deepFreeze({ setId: change.setId, path }),
          );
        }
        const frozenPaths = new Map<string, readonly TokenId[]>();
        for (const [path, owners] of byPath)
          frozenPaths.set(path, freezeSorted(owners));
        this.paths.set(change.setId, frozenPaths);
        for (const [tokenId, locations] of newLocations) {
          const combined = [
            ...(this.locations.get(tokenId) ?? EMPTY_ARRAY),
            ...locations,
          ];
          combined.sort(compareLocations);
          this.locations.set(tokenId, Object.freeze(combined));
        }
        for (const path of frozenPaths.keys()) {
          pathBucketsVisited += 1;
          this.refreshTokenConflict(change.setId, path);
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
        entry.tokens.delete(change.tokenId);
        this.removeTokenOwnership(
          change.setId,
          change.tokenId,
          change.previousPath,
        );
        pathBucketsVisited += 1;
        this.refreshTokenConflict(change.setId, change.previousPath);
        conflictBucketsVisited += 1;
      }
      if (change.path !== undefined) {
        entry.tokens.set(change.tokenId, change.path);
        this.addTokenOwnership(change.setId, change.tokenId, change.path);
        pathBucketsVisited += 1;
        this.refreshTokenConflict(change.setId, change.path);
        conflictBucketsVisited += 1;
      }
      tokensVisited += 1;
    }

    this.conflictsDirty = true;
    this.locationSnapshot = null;
    this.pathSnapshot = null;
    this.onRebuild?.('sets', { tokensVisited });
    return {
      tokensVisited,
      pathBucketsVisited,
      entityNameBucketsVisited,
      conflictBucketsVisited,
    };
  }

  rebuildTokenThemes(modes: ReadonlyMap<string, TokenTheme>): void {
    const owners = new Map<string, string[]>();
    const contexts = new Map<string, { groupId: string; name: string }>();
    this.tokenThemeEntries.clear();
    this.tokenThemeConflictRecords.clear();
    for (const tokenTheme of modes.values()) {
      const key = framedPair(tokenTheme.groupId, tokenTheme.name);
      append(owners, key, tokenTheme.id);
      contexts.set(key, { groupId: tokenTheme.groupId, name: tokenTheme.name });
      this.tokenThemeEntries.set(tokenTheme.id, {
        groupId: tokenTheme.groupId,
        name: tokenTheme.name,
      });
    }
    replaceOwners(this.tokenThemeNames, owners);
    for (const [key, ids] of this.tokenThemeNames) {
      if (ids.length < 2) continue;
      const context = contexts.get(key)!;
      this.tokenThemeConflictRecords.set(
        key,
        deepFreeze({
          kind: 'ThemeNameConflict' as const,
          ...context,
          conflictingIds: ids,
        }),
      );
    }
    this.conflictsDirty = true;
    this.onRebuild?.('themes', { tokensVisited: 0 });
  }

  rebuildTokenThemeGroups(
    collections: ReadonlyMap<string, TokenThemeGroup>,
  ): void {
    const owners = new Map<string, string[]>();
    this.tokenThemeGroupEntries.clear();
    this.tokenThemeGroupConflictRecords.clear();
    for (const group of collections.values()) {
      if (group.id === UNGROUPED_TOKEN_THEME_GROUP_ID) continue;
      append(owners, group.name, group.id);
      this.tokenThemeGroupEntries.set(group.id, { name: group.name });
    }
    replaceOwners(this.tokenThemeGroupNames, owners);
    for (const name of this.tokenThemeGroupNames.keys())
      this.refreshTokenThemeGroupConflict(name);
    this.conflictsDirty = true;
    this.onRebuild?.('themeGroups', { tokensVisited: 0 });
  }

  applyTokenThemeChanges(changes: readonly TokenThemeOwnershipChange[]): void {
    for (const change of changes) {
      const previous = change.previous ?? this.tokenThemeEntries.get(change.id);
      if (previous) {
        const key = framedPair(previous.groupId, previous.name);
        removeOwner(this.tokenThemeNames, key, change.id);
        this.refreshTokenThemeConflict(previous.groupId, previous.name);
        this.tokenThemeEntries.delete(change.id);
      }
      if (change.tokenTheme) {
        const key = framedPair(
          change.tokenTheme.groupId,
          change.tokenTheme.name,
        );
        addOwner(this.tokenThemeNames, key, change.id);
        this.tokenThemeEntries.set(change.id, {
          groupId: change.tokenTheme.groupId,
          name: change.tokenTheme.name,
        });
        this.refreshTokenThemeConflict(
          change.tokenTheme.groupId,
          change.tokenTheme.name,
        );
      }
    }
    this.conflictsDirty = true;
    this.onRebuild?.('themes', { tokensVisited: 0 });
  }

  applyTokenThemeGroupChanges(
    changes: readonly TokenThemeGroupOwnershipChange[],
  ): void {
    for (const change of changes) {
      const previous =
        change.previous ?? this.tokenThemeGroupEntries.get(change.id);
      if (change.id === UNGROUPED_TOKEN_THEME_GROUP_ID) continue;
      if (previous) {
        removeOwner(this.tokenThemeGroupNames, previous.name, change.id);
        this.refreshTokenThemeGroupConflict(previous.name);
        this.tokenThemeGroupEntries.delete(change.id);
      }
      if (change.tokenThemeGroup) {
        addOwner(
          this.tokenThemeGroupNames,
          change.tokenThemeGroup.name,
          change.id,
        );
        this.tokenThemeGroupEntries.set(change.id, {
          name: change.tokenThemeGroup.name,
        });
        this.refreshTokenThemeGroupConflict(change.tokenThemeGroup.name);
      }
    }
    this.conflictsDirty = true;
    this.onRebuild?.('themeGroups', { tokensVisited: 0 });
  }

  getLocations(tokenId: TokenId): readonly TokenLocation[] {
    return this.locations.get(tokenId) ?? EMPTY_ARRAY;
  }

  getPathOwners(setId: string, path: string): readonly TokenId[] {
    return this.paths.get(setId)?.get(path) ?? EMPTY_ARRAY;
  }

  getSetNameOwners(name: string): readonly string[] {
    return this.setNames.get(name) ?? EMPTY_ARRAY;
  }
  getTokenThemeGroupNameOwners(name: string): readonly string[] {
    return this.tokenThemeGroupNames.get(name) ?? EMPTY_ARRAY;
  }
  getTokenThemeNameOwners(groupId: string, name: string): readonly string[] {
    return this.tokenThemeNames.get(framedPair(groupId, name)) ?? EMPTY_ARRAY;
  }
  getConflicts(): readonly TokenNameConflictState[] {
    if (this.conflictsDirty) {
      this.conflicts = freezeConflicts([
        ...this.tokenConflictRecords.values(),
        ...this.setConflictRecords.values(),
        ...this.tokenThemeGroupConflictRecords.values(),
        ...this.tokenThemeConflictRecords.values(),
      ]);
      this.conflictsDirty = false;
    }
    return this.conflicts;
  }
  getLocationIndex(): ReadonlyMap<TokenId, readonly TokenLocation[]> {
    if (!this.locationSnapshot) {
      this.locationSnapshot = persistentOrderedMapFrom(this.locations);
    }
    return this.locationSnapshot;
  }
  getPathIndex(): ReadonlyMap<string, ReadonlyMap<string, readonly TokenId[]>> {
    if (!this.pathSnapshot) {
      this.pathSnapshot = persistentOrderedMapFrom(
        [...this.paths].map(
          ([setId, paths]) => [setId, persistentOrderedMapFrom(paths)] as const,
        ),
      );
    }
    return this.pathSnapshot;
  }
  tokenIds(): IterableIterator<TokenId> {
    return this.locations.keys();
  }

  private ensurePathMap(setId: string): Map<string, readonly TokenId[]> {
    let byPath = this.paths.get(setId);
    if (!byPath) {
      byPath = new Map();
      this.paths.set(setId, byPath);
    }
    return byPath;
  }

  private addTokenOwnership(
    setId: string,
    tokenId: TokenId,
    path: string,
  ): void {
    const byPath = this.ensurePathMap(setId);
    addOwner(byPath, path, tokenId);
    const location = deepFreeze({ setId, path });
    const ownedLocations = [
      ...(this.locations.get(tokenId) ?? EMPTY_ARRAY),
      location,
    ];
    ownedLocations.sort(compareLocations);
    this.locations.set(tokenId, Object.freeze(ownedLocations));
  }

  private removeTokenOwnership(
    setId: string,
    tokenId: TokenId,
    path: string,
  ): void {
    const byPath = this.paths.get(setId);
    if (byPath) removeOwner(byPath, path, tokenId);
    const remaining = (this.locations.get(tokenId) ?? EMPTY_ARRAY).filter(
      (location) => location.setId !== setId || location.path !== path,
    );
    if (remaining.length === 0) this.locations.delete(tokenId);
    else this.locations.set(tokenId, Object.freeze(remaining));
  }

  private refreshTokenConflict(setId: string, path: string): void {
    const key = framedPair(setId, path);
    const conflictingIds = this.paths.get(setId)?.get(path) ?? EMPTY_ARRAY;
    if (conflictingIds.length < 2) {
      this.tokenConflictRecords.delete(key);
      return;
    }
    this.tokenConflictRecords.set(
      key,
      deepFreeze({
        kind: 'TokenNameConflict' as const,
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
      deepFreeze({
        kind: 'TokenSetNameConflict' as const,
        name,
        conflictingIds,
      }),
    );
  }

  private refreshTokenThemeGroupConflict(name: string): void {
    const conflictingIds = this.tokenThemeGroupNames.get(name) ?? EMPTY_ARRAY;
    if (conflictingIds.length < 2) {
      this.tokenThemeGroupConflictRecords.delete(name);
      return;
    }
    this.tokenThemeGroupConflictRecords.set(
      name,
      deepFreeze({
        kind: 'ThemeGroupNameConflict' as const,
        name,
        conflictingIds,
      }),
    );
  }

  private refreshTokenThemeConflict(groupId: string, name: string): void {
    const key = framedPair(groupId, name);
    const conflictingIds = this.tokenThemeNames.get(key) ?? EMPTY_ARRAY;
    if (conflictingIds.length < 2) {
      this.tokenThemeConflictRecords.delete(key);
      return;
    }
    this.tokenThemeConflictRecords.set(
      key,
      deepFreeze({
        kind: 'ThemeNameConflict' as const,
        groupId,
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

function addOwner<K, V extends string>(
  map: Map<K, readonly V[]>,
  key: K,
  value: V,
): void {
  map.set(key, freezeSorted([...(map.get(key) ?? []), value]));
}

function removeOwner<K, V extends string>(
  map: Map<K, readonly V[]>,
  key: K,
  value: V,
): void {
  const remaining = (map.get(key) ?? []).filter(
    (candidate) => candidate !== value,
  );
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
  conflicts: TokenNameConflictState[],
): readonly TokenNameConflictState[] {
  conflicts.sort(compareConflicts);
  return Object.freeze(conflicts);
}

function compareConflicts(
  left: TokenNameConflictState,
  right: TokenNameConflictState,
): number {
  const kind = compareCodeUnits(left.kind, right.kind);
  if (kind !== 0) return kind;
  switch (left.kind) {
    case 'TokenNameConflict': {
      const narrowed = right as Extract<
        TokenNameConflictState,
        { kind: 'TokenNameConflict' }
      >;
      return (
        compareCodeUnits(left.setId, narrowed.setId) ||
        compareCodeUnits(left.path, narrowed.path)
      );
    }
    case 'ThemeNameConflict': {
      const narrowed = right as Extract<
        TokenNameConflictState,
        { kind: 'ThemeNameConflict' }
      >;
      // Scope id first, then the human-visible name — the same shape as
      // `TokenNameConflict` above, which orders by `setId` then `path`.
      //
      // A Token Theme names its Group by ID, so ordering by the Group's NAME
      // would mean denormalizing that name onto the conflict record. These
      // records are rebuilt from THEME changes; renaming a Group does not
      // rebuild them, so the copy would go stale and the list would sort by a
      // name no longer on screen. Sorting by the stable id keeps the order
      // defined.
      return (
        compareCodeUnits(left.groupId, narrowed.groupId) ||
        compareCodeUnits(left.name, narrowed.name)
      );
    }
    case 'TokenSetNameConflict':
    case 'ThemeGroupNameConflict':
      return compareCodeUnits(left.name, (right as typeof left).name);
  }
}

function framedPair(left: string, right: string): string {
  return `${left.length}:${left}${right.length}:${right}`;
}

function compareLocations(left: TokenLocation, right: TokenLocation): number {
  return (
    compareCodeUnits(left.setId, right.setId) ||
    compareCodeUnits(left.path, right.path)
  );
}
