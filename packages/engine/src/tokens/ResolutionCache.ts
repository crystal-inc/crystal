/**
 * Resolver-cache collaborator for `TokenStore`. Sole owner of the three
 * lazily-rebuilt resolution caches (`flatContext`, `enabledPaths`, and the
 * per-owner resolution-snapshot cache) reading canonical token data plus
 * the preview projection through an injected `ResolutionSource`. The facade
 * invalidates (or incrementally refreshes) these caches at each observer tick;
 * the flat caches rebuild lazily on the next read.
 *
 * The snapshot-cache key is `storeVersion:projectionContext:scope:effectiveModes`:
 * lazily rebuilt on a `storeVersion` bump (canonical edit) or a projection
 * revision change, so a cached snapshot is returned by reference identity until
 * one of those inputs moves.
 */

import { createCacheScope, deepFreeze } from '@repo/shared';
import { compareCodeUnits } from './conflicts';
import type {
  MaterializedToken,
  ResolvedValue,
  TokenSetStatus,
  Token,
  TokenId,
  TokenThemeGroup,
  TokenLocationResult,
  TokenTheme,
  TokenPathResult,
} from './types';
import { resolveFromContext } from './resolution';
import type {
  ResolutionResult,
  TokenResolutionContext,
  TokenResolutionLookup,
} from './resolution';
import { emptyPersistentOrderedMap } from '../collections/PersistentOrderedMap';
import { PersistentPositionedMap } from '../collections/PersistentPositionedMap';
import {
  EnabledPaths,
  type FlatContext,
  type FlatContextEntry,
} from './EnabledPaths';
import { crossSetPosition } from './tokenPositions';
import {
  TokenPreviewStore,
  type TokenPreviewOwner,
} from './preview/TokenPreviewStore';
import { deriveActiveTokenThemeSetStatuses } from './tokenThemeStatus';

export type TokenPreviewSelection =
  | { readonly kind: 'canonical' }
  | { readonly kind: 'owner'; readonly owner: TokenPreviewOwner };

export interface TokenResolutionSnapshotOptions {
  /** Explicit selections are computed without retaining gesture owners in caches. */
  readonly previewSelection?: TokenPreviewSelection;
  readonly themeOverrides?: Readonly<Record<string, string>>;
  readonly excludePreviewOwner?: TokenPreviewOwner;
  readonly tokenThemeProjection?: {
    readonly modes: ReadonlyMap<string, TokenTheme>;
    readonly collections: ReadonlyMap<string, TokenThemeGroup>;
    readonly activeModes: ReadonlyMap<string, string>;
    readonly additionalSetIds: readonly string[];
  };
}

export interface TokenResolutionSnapshot {
  readonly flatContext: ReadonlyMap<string, Token>;
  readonly enabledPaths: ReadonlySet<string>;
  readonly setStatuses: ReadonlyMap<string, TokenSetStatus>;
  readonly revision: {
    readonly storeVersion: number;
    readonly projectionRevision: number;
    readonly scope: 'global' | 'scoped';
    readonly effectiveModes: string;
  };
}

/** The subset of a set's shadow the resolver reads: id + canonical tokens. */
export interface ResolutionSetState {
  readonly id: string;
  readonly tokens: PersistentPositionedMap<TokenId, MaterializedToken>;
}

/**
 * The store's token-data accessors the resolver reads from. Kept narrow so
 * the cache owns ONLY the derived resolution state and never the canonical
 * Y.Doc-backed slices.
 */
export interface ResolutionSource {
  getStoreVersion(): number;
  /** The document's base font size: what a `rem` in this store is worth. */
  getBaseFontSize(): number;
  getSetOrder(): readonly string[];
  getTokenSetStatus(setId: string): TokenSetStatus;
  getSetState(setId: string): ResolutionSetState | undefined;
  setIds(): Iterable<string>;
  getTokenLocation(tokenId: TokenId): TokenLocationResult;
  getTokenAtPath(setId: string, path: string): TokenPathResult;
  getActiveModes(): ReadonlyMap<string, string>;
  forEachActiveMode(cb: (themeId: string, themeGroupId: string) => void): void;
  getMode(themeId: string): TokenTheme | undefined;
  getCollection(themeGroupId: string): TokenThemeGroup | undefined;
}

export class ResolutionCache {
  private readonly cacheScope = createCacheScope();
  private readonly flatContext = this.cacheScope.slot<FlatContext | null>(null);
  private readonly enabledPaths = this.cacheScope.slot<EnabledPaths | null>(
    null,
  );
  /** The Set order the cached positions were taken in. */
  private readonly setOrder = this.cacheScope.slot<readonly string[]>([]);
  private readonly resolutionSnapshots = this.cacheScope.map<
    TokenPreviewOwner | null,
    Map<string, TokenResolutionSnapshot>
  >();
  // Owned by this TokenStore. Canonical edits change the key; drafts do not.
  // Bound retained theme combinations even when callers supply arbitrary overrides.
  private readonly canonicalSnapshots = this.cacheScope.boundedMap<
    string,
    TokenResolutionSnapshot
  >(32);

  private readonly source: ResolutionSource;
  private readonly previewStore: TokenPreviewStore;

  constructor(source: ResolutionSource, previewStore: TokenPreviewStore) {
    this.source = source;
    this.previewStore = previewStore;
  }

  getFlatContext(): ReadonlyMap<string, Token> {
    if (!this.flatContext.current) this.rebuildCaches();
    return this.flatContext.current!;
  }

  getEnabledPaths(): ReadonlySet<string> {
    if (!this.enabledPaths.current) this.rebuildCaches();
    return this.enabledPaths.current!;
  }

  resolve(path: string): ResolutionResult<ResolvedValue> {
    return resolveFromContext(path, this.getResolutionContext());
  }

  getResolutionContext(): TokenResolutionContext {
    return Object.freeze({
      lookup: (path: string): TokenResolutionLookup =>
        this.lookupActivePath(path),
      baseFontSize: this.source.getBaseFontSize(),
    });
  }

  /**
   * The cached flat context, read as a resolution context for THIS document.
   *
   * `getFlatContext()` alone is a bare `ReadonlyMap` and therefore says nothing
   * about the base font size, so anything resolving through it measured `rem`
   * against 16 whatever the document's setting was. Surfaces that display a
   * resolved value read this instead.
   *
   * Distinct from `getResolutionContext()` above, which resolves each path
   * across the Sets on every lookup so it can report a Conflict. This one is
   * the cheap cached map, which is what a panel rendering hundreds of rows
   * wants.
   */
  getFlatResolutionContext(): TokenResolutionContext {
    const tokens = this.getFlatContext();
    return Object.freeze({
      lookup: (path: string): TokenResolutionLookup => {
        const token = tokens.get(path);
        return token ? { kind: 'Found', token } : { kind: 'Missing', path };
      },
      baseFontSize: this.source.getBaseFontSize(),
    });
  }

  getResolutionSnapshot(
    options: TokenResolutionSnapshotOptions = {},
  ): TokenResolutionSnapshot {
    if (options.previewSelection && options.excludePreviewOwner)
      throw new Error(
        'previewSelection and excludePreviewOwner are mutually exclusive',
      );
    const scope =
      options.themeOverrides || options.tokenThemeProjection
        ? 'scoped'
        : 'global';
    const effectiveModeMap = new Map(this.source.getActiveModes());
    if (options.tokenThemeProjection) {
      for (const [themeGroupId, themeId] of options.tokenThemeProjection
        .activeModes) {
        effectiveModeMap.set(themeGroupId, themeId);
      }
    }
    if (options.themeOverrides) {
      for (const [themeGroupId, themeId] of Object.entries(
        options.themeOverrides,
      )) {
        effectiveModeMap.set(themeGroupId, themeId);
      }
    }
    const effectiveModes = normalizedModeKey(
      Object.fromEntries(effectiveModeMap),
    );
    if (options.previewSelection) {
      const storeVersion = this.source.getStoreVersion();
      const key =
        options.previewSelection.kind === 'canonical' &&
        !options.tokenThemeProjection
          ? `${storeVersion}:${scope}:${effectiveModes}`
          : undefined;
      const cached =
        key === undefined ? undefined : this.canonicalSnapshots.get(key);
      if (cached) return cached;
      const values = this.getContextForEffectiveModes(
        effectiveModeMap,
        (id) =>
          options.tokenThemeProjection?.modes.get(id) ??
          this.source.getMode(id),
        (id) =>
          options.tokenThemeProjection?.collections.get(id) ??
          this.source.getCollection(id),
        undefined,
        options.tokenThemeProjection?.additionalSetIds ?? [],
        options.previewSelection,
      );
      const snapshot = Object.freeze({
        ...values,
        revision: Object.freeze({
          storeVersion,
          projectionRevision:
            options.previewSelection.kind === 'canonical'
              ? 0
              : this.previewStore.getOwnerContextRevision(
                  options.previewSelection.owner,
                ),
          scope,
          effectiveModes,
        }),
      });
      if (key !== undefined) this.canonicalSnapshots.set(key, snapshot);
      return snapshot;
    }
    const projectionRevision = this.previewStore.getContextRevision(
      options.excludePreviewOwner,
    );
    const projectionContext = this.previewStore.getContextKey(
      options.excludePreviewOwner,
    );
    const key = `${this.source.getStoreVersion()}:${projectionContext}:${scope}:${effectiveModes}`;
    const ownerKey = options.excludePreviewOwner ?? null;
    let ownerSnapshots = this.resolutionSnapshots.get(ownerKey);
    const cached = options.tokenThemeProjection
      ? undefined
      : ownerSnapshots?.get(key);
    if (cached) return cached;

    const values = options.tokenThemeProjection
      ? this.getContextForEffectiveModes(
          effectiveModeMap,
          (themeId) =>
            options.tokenThemeProjection!.modes.get(themeId) ??
            this.source.getMode(themeId),
          (groupId) =>
            options.tokenThemeProjection!.collections.get(groupId) ??
            this.source.getCollection(groupId),
          options.excludePreviewOwner,
          options.tokenThemeProjection.additionalSetIds,
        )
      : options.themeOverrides
        ? this.getContextWithOverrides(
            { ...options.themeOverrides },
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
              setStatuses: this.buildSetStatuses((setId) =>
                this.source.getTokenSetStatus(setId),
              ),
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
    if (!options.tokenThemeProjection) {
      if (!ownerSnapshots) {
        ownerSnapshots = new Map();
        this.resolutionSnapshots.set(ownerKey, ownerSnapshots);
      }
      ownerSnapshots.set(key, snapshot);
    }
    return snapshot;
  }

  /**
   * Per-node context for tokens resolution where the caller provides a map
   * of `themeGroupId → themeId` overrides that take precedence over the global
   * active modes. Used by propagation when a node (or an ancestor frame) has
   * a `themeOverrides` component scoping that subtree to specific modes.
   *
   * Not cached: call sites are expected to be per-node and infrequent; a
   * worker-level cache on `overrides` signature would be premature here.
   */
  getContextWithOverrides(
    overrides: Record<string, string>,
    excludePreviewOwner?: TokenPreviewOwner,
  ): {
    flatContext: ReadonlyMap<string, Token>;
    enabledPaths: ReadonlySet<string>;
    setStatuses: ReadonlyMap<string, TokenSetStatus>;
  } {
    // 1. Compute effective active modes: global overlaid with per-node overrides.
    const effectiveModes = new Map<string, string>();
    this.source.forEachActiveMode((themeId, themeGroupId) => {
      effectiveModes.set(themeGroupId, themeId);
    });
    for (const [themeGroupId, themeId] of Object.entries(overrides)) {
      effectiveModes.set(themeGroupId, themeId);
    }

    // 2. Derive per-set status from effectiveModes (mirrors
    //    active-Token Theme derivation, but without touching the Y.Doc).
    return this.getContextForEffectiveModes(
      effectiveModes,
      (themeId) => this.source.getMode(themeId),
      (groupId) => this.source.getCollection(groupId),
      excludePreviewOwner,
    );
  }

  private getContextForEffectiveModes(
    effectiveModes: ReadonlyMap<string, string>,
    getTokenTheme: (themeId: string) => TokenTheme | undefined,
    getGroup: (groupId: string) => TokenThemeGroup | undefined,
    excludePreviewOwner?: TokenPreviewOwner,
    additionalSetIds: readonly string[] = [],
    previewSelection?: TokenPreviewSelection,
  ) {
    const setIds = [...this.source.setIds(), ...additionalSetIds];
    const effectiveStatuses = deriveActiveTokenThemeSetStatuses(
      setIds,
      effectiveModes.entries(),
      getTokenTheme,
      getGroup,
    );
    return this.buildResolutionValues(
      (setId) =>
        effectiveStatuses?.get(setId) ?? this.source.getTokenSetStatus(setId),
      excludePreviewOwner,
      additionalSetIds,
      previewSelection,
    );
  }

  /** Every ordered Set's Tokens by path, through the same preview lens as a snapshot. */
  effectiveTokensBySet(
    options: Pick<
      TokenResolutionSnapshotOptions,
      'excludePreviewOwner' | 'previewSelection'
    > = {},
  ): Map<string, ReadonlyMap<string, readonly MaterializedToken[]>> {
    const sets = new Map<
      string,
      ReadonlyMap<string, readonly MaterializedToken[]>
    >();
    for (const setId of this.source.getSetOrder()) {
      const set = this.source.getSetState(setId);
      sets.set(
        setId,
        set
          ? this.getEffectiveTokensByPath(
              set,
              options.excludePreviewOwner,
              options.previewSelection,
            )
          : new Map(),
      );
    }
    return sets;
  }

  /** Drop the flat caches + every snapshot (any canonical / mode / status edit). */
  invalidate(): void {
    this.cacheScope.clear();
  }

  dispose(): void {
    this.cacheScope.dispose();
  }

  /**
   * Preview-scoped invalidation: drop the flat caches, and, when exactly one
   * owner changed, keep only the snapshots that EXCLUDE that owner (they can't
   * have seen its change); otherwise clear all snapshots.
   */
  invalidatePreviews(affectedOwners: readonly TokenPreviewOwner[]): void {
    this.flatContext.current = null;
    this.enabledPaths.current = null;
    if (affectedOwners.length !== 1) {
      this.resolutionSnapshots.clear();
      return;
    }
    const unchangedOwner = affectedOwners[0]!;
    for (const owner of this.resolutionSnapshots.keys()) {
      if (owner !== unchangedOwner) this.resolutionSnapshots.delete(owner);
    }
  }

  /**
   * Bring the cached paths up to date after `paths` changed, at a cost that
   * depends on how many changed, not on how many there are. The result is what
   * a rebuild answers, order included: each path stands at its Token's position
   * in the document.
   */
  refreshCachedPaths(paths: ReadonlySet<string>): number {
    this.canonicalSnapshots.clear();
    if (this.previewStore.hasPreviews()) {
      this.invalidate();
      return 0;
    }
    if (!this.flatContext.current || !this.enabledPaths.current) return 0;
    const setOrder = this.source.getSetOrder();
    // The cached positions count Sets in the order they were taken in.
    if (setOrder !== this.setOrder.current) {
      this.invalidate();
      return 0;
    }
    let tokensVisited = 0;
    const before = this.flatContext.current;
    const gone: string[] = [];
    const placed: FlatContextEntry[] = [];
    for (const path of paths) {
      const cascade = new PathCascade();
      for (let setIndex = 0; setIndex < setOrder.length; setIndex += 1) {
        const setId = setOrder[setIndex]!;
        if (this.source.getTokenSetStatus(setId) === 'disabled') continue;
        tokensVisited += 1;
        const located = this.source.getTokenAtPath(setId, path);
        if (located.kind === 'Missing') continue;
        const set = this.source.getSetState(setId);
        const token = set && this.tokenLocated(set, located);
        if (token !== undefined) cascade.apply(set!, setIndex, token);
      }
      const entry = cascade.entryAt(path);
      if (entry) placed.push(entry);
      else gone.push(path);
    }
    const after = before.withChanges(gone, placed);
    this.flatContext.current = after;
    this.enabledPaths.current = this.enabledPaths.current.refreshed(
      before,
      gone,
      placed,
      after,
    );
    return tokensVisited;
  }

  /** The Set's Token found at a path, or null when several conflict there;
   * Tokens another Set also claims do not count. */
  private tokenLocated(
    set: ResolutionSetState,
    located: Exclude<TokenPathResult, { kind: 'Missing' }>,
  ): MaterializedToken | null | undefined {
    const isOwn = (id: TokenId) =>
      this.source.getTokenLocation(id).kind === 'Found';
    if (located.kind === 'Found')
      return isOwn(located.tokenId)
        ? set.tokens.get(located.tokenId)
        : undefined;
    const own = located.conflictingIds.filter(isOwn);
    return own.length > 1 ? null : own[0] && set.tokens.get(own[0]);
  }

  private rebuildCaches(): void {
    const values = this.buildResolutionValues((setId) =>
      this.source.getTokenSetStatus(setId),
    );
    this.flatContext.current = values.flatContext;
    this.enabledPaths.current = values.enabledPaths;
    this.setOrder.current = this.source.getSetOrder();
  }

  private lookupActivePath(path: string): TokenResolutionLookup {
    let result: TokenResolutionLookup = { kind: 'Missing', path };
    for (const setId of this.source.getSetOrder()) {
      if (this.source.getTokenSetStatus(setId) === 'disabled') continue;
      const candidates = this.getEffectiveTokensAtPath(setId, path);
      if (candidates.length > 1) {
        result = {
          kind: 'Conflict',
          path,
          conflictingIds: Object.freeze(candidates.map((token) => token.id)),
        };
        continue;
      }
      const token = candidates[0];
      if (token) result = { kind: 'Found', token };
    }
    return result;
  }

  private buildResolutionValues(
    statusForSet: (setId: string) => TokenSetStatus,
    excludePreviewOwner?: TokenPreviewOwner,
    additionalSetIds: readonly string[] = [],
    previewSelection?: TokenPreviewSelection,
  ): {
    flatContext: FlatContext;
    enabledPaths: EnabledPaths;
    setStatuses: ReadonlyMap<string, TokenSetStatus>;
  } {
    const cascades = new Map<string, PathCascade>();
    let setStatuses = emptyPersistentOrderedMap<string, TokenSetStatus>();
    const enabledSets = new Set<string>();
    for (const [setIndex, setId] of this.source.getSetOrder().entries()) {
      const status = statusForSet(setId);
      setStatuses = setStatuses.withEntry(setId, status);
      if (status === 'disabled') continue;
      if (status === 'enabled') enabledSets.add(setId);
      const set = this.source.getSetState(setId);
      if (!set) continue;
      for (const [path, tokens] of this.getEffectiveTokensByPath(
        set,
        excludePreviewOwner,
        previewSelection,
      )) {
        let cascade = cascades.get(path);
        if (!cascade) cascades.set(path, (cascade = new PathCascade()));
        cascade.apply(set, setIndex, tokens.length === 1 ? tokens[0]! : null);
      }
    }
    const entries: FlatContextEntry[] = [];
    for (const [path, cascade] of cascades) {
      const entry = cascade.entryAt(path);
      if (entry) entries.push(entry);
    }
    entries.sort((left, right) => left.position - right.position);
    const flatContext = PersistentPositionedMap.from(entries);
    for (const setId of additionalSetIds) {
      if (!setStatuses.has(setId)) {
        setStatuses = setStatuses.withEntry(setId, statusForSet(setId));
      }
    }
    return deepFreeze({
      flatContext,
      enabledPaths: EnabledPaths.of(flatContext, enabledSets),
      setStatuses,
    });
  }

  private buildSetStatuses(statusForSet: (setId: string) => TokenSetStatus) {
    let statuses = emptyPersistentOrderedMap<string, TokenSetStatus>();
    for (const setId of this.source.getSetOrder()) {
      statuses = statuses.withEntry(setId, statusForSet(setId));
    }
    return statuses;
  }

  private getEffectiveTokensByPath(
    set: ResolutionSetState,
    excludePreviewOwner?: TokenPreviewOwner,
    previewSelection?: TokenPreviewSelection,
  ): Map<string, MaterializedToken[]> {
    const paths = new Map<string, MaterializedToken[]>();
    for (const canonical of set.tokens.values()) {
      if (this.source.getTokenLocation(canonical.id).kind !== 'Found') continue;
      const token =
        previewSelection?.kind === 'canonical'
          ? canonical
          : previewSelection?.kind === 'owner'
            ? this.previewStore.getForOwner(canonical, previewSelection.owner)
            : this.previewStore.getEffective(canonical, excludePreviewOwner);
      if (token.setId !== set.id) continue;
      const bucket = paths.get(token.path);
      if (bucket) bucket.push(token);
      else paths.set(token.path, [token]);
    }
    return paths;
  }

  private getEffectiveTokensAtPath(
    setId: string,
    path: string,
  ): MaterializedToken[] {
    const set = this.source.getSetState(setId);
    if (!set) return [];
    return this.getEffectiveTokensByPath(set).get(path) ?? [];
  }
}

/**
 * What the Sets, applied in cascade order, leave at one path: the last Token,
 * in the place of the first since a conflict cleared the path.
 */
class PathCascade {
  private winner: MaterializedToken | null = null;
  private position = 0;

  /** The next Set's Token at the path; null when several conflict there. */
  apply(
    set: ResolutionSetState,
    setIndex: number,
    token: MaterializedToken | null,
  ): void {
    if (!token) {
      this.winner = null;
      return;
    }
    if (!this.winner)
      this.position = crossSetPosition(
        setIndex,
        set.tokens.positionOf(token.id)!,
      );
    this.winner = token;
  }

  entryAt(key: string): FlatContextEntry | null {
    const { winner: value, position } = this;
    return value && { key, value, position };
  }
}

function normalizedModeKey(modes: Readonly<Record<string, string>>): string {
  return Object.entries(modes)
    .sort(([left], [right]) => compareCodeUnits(left, right))
    .map(
      ([themeGroupId, themeId]) =>
        `${themeGroupId.length}:${themeGroupId}${themeId.length}:${themeId}`,
    )
    .join('|');
}
