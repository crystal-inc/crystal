/**
 * Resolver-cache collaborator for `VariableStore`. Sole owner of the three
 * lazily-rebuilt resolution caches — `flatContext`, `enabledPaths`, and the
 * per-owner resolution-snapshot cache — reading canonical variable data plus
 * the preview projection through an injected `ResolutionSource`. The facade
 * invalidates (or incrementally refreshes) these caches at each observer tick;
 * the flat caches rebuild lazily on the next read.
 *
 * The snapshot-cache key is `storeVersion:projectionContext:scope:effectiveModes`
 * — lazily rebuilt on a `storeVersion` bump (canonical edit) or a projection
 * revision change, so a cached snapshot is returned by reference identity until
 * one of those inputs moves.
 */

import { deepFreeze } from '@repo/shared';
import { compareCodeUnits } from './conflicts';
import type {
  MaterializedVariable,
  ResolvedValue,
  TokenSetStatus,
  Variable,
  VariableId,
  VariableCollection,
  VariableLocationResult,
  VariableMode,
  VariablePathResult,
} from './types';
import { resolveFromContext } from './resolution';
import type {
  ResolutionResult,
  VariableResolutionContext,
  VariableResolutionLookup,
} from './resolution';
import {
  emptyPersistentOrderedMap,
  PersistentOrderedMap,
  PersistentOrderedSet,
} from '../collections/PersistentOrderedMap';
import {
  VariablePreviewStore,
  type VariablePreviewOwner,
} from './preview/VariablePreviewStore';
import { deriveActiveThemeSetStatuses } from './themeStatus';

export interface VariableResolutionSnapshotOptions {
  readonly modeOverrides?: Readonly<Record<string, string>>;
  readonly excludePreviewOwner?: VariablePreviewOwner;
  readonly themeProjection?: {
    readonly modes: ReadonlyMap<string, VariableMode>;
    readonly collections: ReadonlyMap<string, VariableCollection>;
    readonly activeModes: ReadonlyMap<string, string>;
    readonly additionalSetIds: readonly string[];
  };
}

export interface VariableResolutionSnapshot {
  readonly flatContext: ReadonlyMap<string, Variable>;
  readonly enabledPaths: ReadonlySet<string>;
  readonly setStatuses: ReadonlyMap<string, TokenSetStatus>;
  readonly revision: {
    readonly storeVersion: number;
    readonly projectionRevision: number;
    readonly scope: 'global' | 'scoped';
    readonly effectiveModes: string;
  };
}

/** The subset of a set's shadow the resolver reads: id + canonical variables. */
export interface ResolutionSetState {
  readonly id: string;
  readonly variables: PersistentOrderedMap<VariableId, MaterializedVariable>;
}

/**
 * The store's variable-data accessors the resolver reads from. Kept narrow so
 * the cache owns ONLY the derived resolution state and never the canonical
 * Y.Doc-backed slices.
 */
export interface ResolutionSource {
  getStoreVersion(): number;
  getSetOrder(): readonly string[];
  getTokenSetStatus(setId: string): TokenSetStatus;
  getSetState(setId: string): ResolutionSetState | undefined;
  setIds(): Iterable<string>;
  getVariableLocation(variableId: VariableId): VariableLocationResult;
  getVariableAtPath(setId: string, path: string): VariablePathResult;
  getActiveModes(): ReadonlyMap<string, string>;
  forEachActiveMode(cb: (modeId: string, collectionId: string) => void): void;
  getMode(modeId: string): VariableMode | undefined;
  getCollection(collectionId: string): VariableCollection | undefined;
}

export class ResolutionCache {
  private flatContext: PersistentOrderedMap<string, Variable> | null = null;
  private enabledPaths: PersistentOrderedSet<string> | null = null;
  private readonly resolutionSnapshots = new Map<
    VariablePreviewOwner | null,
    Map<string, VariableResolutionSnapshot>
  >();

  private readonly source: ResolutionSource;
  private readonly previewStore: VariablePreviewStore;

  constructor(source: ResolutionSource, previewStore: VariablePreviewStore) {
    this.source = source;
    this.previewStore = previewStore;
  }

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
    const scope = options.modeOverrides || options.themeProjection ? 'scoped' : 'global';
    const effectiveModeMap = new Map(this.source.getActiveModes());
    if (options.themeProjection) {
      for (const [collectionId, modeId] of options.themeProjection.activeModes) {
        effectiveModeMap.set(collectionId, modeId);
      }
    }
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
    const key = `${this.source.getStoreVersion()}:${projectionContext}:${scope}:${effectiveModes}`;
    const ownerKey = options.excludePreviewOwner ?? null;
    let ownerSnapshots = this.resolutionSnapshots.get(ownerKey);
    const cached = options.themeProjection ? undefined : ownerSnapshots?.get(key);
    if (cached) return cached;

    const values = options.themeProjection
      ? this.getContextForEffectiveModes(
          effectiveModeMap,
          (themeId) => options.themeProjection!.modes.get(themeId) ?? this.source.getMode(themeId),
          (groupId) =>
            options.themeProjection!.collections.get(groupId) ?? this.source.getCollection(groupId),
          options.excludePreviewOwner,
          options.themeProjection.additionalSetIds,
        )
      : options.modeOverrides
      ? this.getContextWithOverrides(
          { ...options.modeOverrides },
          options.excludePreviewOwner,
        )
      : options.excludePreviewOwner
        ? this.buildResolutionValues(
            (setId) => this.source.getTokenSetStatus(setId),
            options.excludePreviewOwner,
          )
        : {
            flatContext: this.getFlatContext(),
            enabledPaths: this.getEnabledPaths(),
            setStatuses: this.buildSetStatuses((setId) => this.source.getTokenSetStatus(setId)),
          };
    const snapshot = Object.freeze({
      ...values,
      revision: Object.freeze({
        storeVersion: this.source.getStoreVersion(),
        projectionRevision,
        scope,
        effectiveModes,
      }),
    });
    if (!options.themeProjection) {
      if (!ownerSnapshots) {
        ownerSnapshots = new Map();
        this.resolutionSnapshots.set(ownerKey, ownerSnapshots);
      }
      ownerSnapshots.set(key, snapshot);
    }
    return snapshot;
  }

  /**
   * Per-node context for variables resolution where the caller provides a map
   * of `collectionId → modeId` overrides that take precedence over the global
   * active modes. Used by propagation when a node (or an ancestor frame) has
   * a `variableModeOverrides` component scoping that subtree to specific modes.
   *
   * Not cached — call sites are expected to be per-node and infrequent; a
   * worker-level cache on `overrides` signature would be premature here.
   */
  getContextWithOverrides(
    overrides: Record<string, string>,
    excludePreviewOwner?: VariablePreviewOwner,
  ): {
    flatContext: ReadonlyMap<string, Variable>;
    enabledPaths: ReadonlySet<string>;
    setStatuses: ReadonlyMap<string, TokenSetStatus>;
  } {
    // 1. Compute effective active modes: global overlaid with per-node overrides.
    const effectiveModes = new Map<string, string>();
    this.source.forEachActiveMode((modeId, collectionId) => {
      effectiveModes.set(collectionId, modeId);
    });
    for (const [collectionId, modeId] of Object.entries(overrides)) {
      effectiveModes.set(collectionId, modeId);
    }

    // 2. Derive per-set status from effectiveModes (mirrors
    //    active-Theme derivation, but without touching the Y.Doc).
    return this.getContextForEffectiveModes(
      effectiveModes,
      (themeId) => this.source.getMode(themeId),
      (groupId) => this.source.getCollection(groupId),
      excludePreviewOwner,
    );
  }

  private getContextForEffectiveModes(
    effectiveModes: ReadonlyMap<string, string>,
    getTheme: (themeId: string) => VariableMode | undefined,
    getGroup: (groupId: string) => VariableCollection | undefined,
    excludePreviewOwner?: VariablePreviewOwner,
    additionalSetIds: readonly string[] = [],
  ) {
    const setIds = [...this.source.setIds(), ...additionalSetIds];
    const effectiveStatuses = deriveActiveThemeSetStatuses(
      setIds,
      effectiveModes.entries(),
      getTheme,
      getGroup,
    );
    return this.buildResolutionValues(
      (setId) => effectiveStatuses?.get(setId) ?? this.source.getTokenSetStatus(setId),
      excludePreviewOwner,
      additionalSetIds,
    );
  }

  /** Drop the flat caches + every snapshot (any canonical / mode / status edit). */
  invalidate(): void {
    this.flatContext = null;
    this.enabledPaths = null;
    this.resolutionSnapshots.clear();
  }

  /**
   * Preview-scoped invalidation: drop the flat caches, and — when exactly one
   * owner changed — keep only the snapshots that EXCLUDE that owner (they can't
   * have seen its change); otherwise clear all snapshots.
   */
  invalidatePreviews(affectedOwners: readonly VariablePreviewOwner[]): void {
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

  refreshCachedPaths(paths: ReadonlySet<string>): number {
    if (this.previewStore.hasPreviews()) {
      this.invalidate();
      return 0;
    }
    if (!this.flatContext || !this.enabledPaths) return 0;
    let variablesVisited = 0;
    for (const path of paths) {
      this.flatContext = this.flatContext.without(path);
      this.enabledPaths = this.enabledPaths.without(path);
      for (const setId of this.source.getSetOrder()) {
        const status = this.source.getTokenSetStatus(setId);
        if (status === 'disabled') continue;
        variablesVisited += 1;
        const located = this.source.getVariableAtPath(setId, path);
        if (located.kind !== 'Found') continue;
        const canonical = this.source
          .getSetState(setId)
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
      this.source.getTokenSetStatus(setId),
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

  private lookupActivePath(path: string): VariableResolutionLookup {
    let result: VariableResolutionLookup = { kind: 'Missing', path };
    for (const setId of this.source.getSetOrder()) {
      if (this.source.getTokenSetStatus(setId) === 'disabled') continue;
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

  private isVariableResolvable(variable: Variable): boolean {
    if (variable.id === undefined || variable.setId === undefined || variable.path === undefined) {
      return false;
    }
    const location = this.source.getVariableLocation(variable.id);
    if (location.kind !== 'Found') return false;
    const path = this.source.getVariableAtPath(variable.setId, variable.path);
    return path.kind === 'Found' && path.variableId === variable.id;
  }

  private buildResolutionValues(
    statusForSet: (setId: string) => TokenSetStatus,
    excludePreviewOwner?: VariablePreviewOwner,
    additionalSetIds: readonly string[] = [],
  ): {
    flatContext: ReadonlyMap<string, Variable>;
    enabledPaths: ReadonlySet<string>;
    setStatuses: ReadonlyMap<string, TokenSetStatus>;
  } {
    let context = emptyPersistentOrderedMap<string, Variable>();
    let enabled = PersistentOrderedSet.empty<string>();
    let setStatuses = emptyPersistentOrderedMap<string, TokenSetStatus>();
    for (const setId of this.source.getSetOrder()) {
      const status = statusForSet(setId);
      setStatuses = setStatuses.withEntry(setId, status);
      if (status === 'disabled') continue;
      const set = this.source.getSetState(setId);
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
    for (const setId of additionalSetIds) {
      if (!setStatuses.has(setId)) {
        setStatuses = setStatuses.withEntry(setId, statusForSet(setId));
      }
    }
    return deepFreeze({ flatContext: context, enabledPaths: enabled, setStatuses });
  }

  private buildSetStatuses(statusForSet: (setId: string) => TokenSetStatus) {
    let statuses = emptyPersistentOrderedMap<string, TokenSetStatus>();
    for (const setId of this.source.getSetOrder()) {
      statuses = statuses.withEntry(setId, statusForSet(setId));
    }
    return statuses;
  }

  private getEffectiveVariablesByPath(
    set: ResolutionSetState,
    excludePreviewOwner?: VariablePreviewOwner,
  ): Map<string, MaterializedVariable[]> {
    const paths = new Map<string, MaterializedVariable[]>();
    for (const canonical of set.variables.values()) {
      if (this.source.getVariableLocation(canonical.id).kind !== 'Found') continue;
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
    const set = this.source.getSetState(setId);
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
