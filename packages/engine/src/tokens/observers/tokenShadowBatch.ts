/**
 * One observer tick's worth of token-shadow reconciliation, shared by the two
 * observers that move tokens in and out of Sets: `onSetsChanged` (Set records
 * and their legacy nested token maps) and `onFlatTokensChanged` (the flat
 * tokens root). Each observer decides WHICH token now sits in which Set; this
 * accumulator applies that to the per-Set state, collects the ownership,
 * dependency and change-notification deltas, and `finish` publishes them
 * exactly as the single sets observer always has.
 */

import type * as Y from 'yjs';
import type { MaterializedToken, TokenId } from '../types';
import type { SetOwnershipChange } from '../NameOwnershipIndex';
import type { MutableTokenRecordChange } from '../storeChanges';
import { SET_TOKENS } from '../keys';
import { materializeTokenSet, type TokenSetState } from '../tokenSetState';
import type { TokenStoreInternals } from '../tokenStoreInternals';

export class TokenShadowBatch {
  readonly ownershipChanges: SetOwnershipChange[] = [];
  readonly changedSetSnapshots = new Set<string>();
  readonly changedSetIds = new Set<string>();
  readonly flatPathsChanged = new Set<string>();
  readonly tokenChanges: MutableTokenRecordChange[] = [];
  invalidateAllFlatCaches = false;
  resolutionContextChanged = false;
  shadowTokensDecoded = 0;

  private readonly internals: TokenStoreInternals;

  constructor(internals: TokenStoreInternals) {
    this.internals = internals;
  }

  recordTokenChange(
    tokenId: TokenId,
    previous: MaterializedToken | undefined,
    current: MaterializedToken | undefined,
  ): void {
    const { dependencyIndex, previewStore } = this.internals;
    if (previous) dependencyIndex.remove(previous);
    if (current) dependencyIndex.upsert(previewStore.getEffective(current));
    this.tokenChanges.push({
      tokenId,
      hadPrevious: previous !== undefined,
      ...(previous?.setId === undefined
        ? {}
        : { previousSetId: previous.setId }),
      ...(previous?.path === undefined ? {} : { previousPath: previous.path }),
      hasCurrent: current !== undefined,
      ...(current?.setId === undefined ? {} : { setId: current.setId }),
      ...(current?.path === undefined ? {} : { path: current.path }),
    });
  }

  /**
   * Make `next` the token `tokenId` resolves to inside live Set `setId`
   * (`undefined` removes it). A Set with no state (removed, or not yet
   * observed in this transaction) is left alone: its own rebuild reads the
   * current membership when it arrives.
   */
  setToken(
    setId: string,
    tokenId: TokenId,
    next: MaterializedToken | undefined,
  ): void {
    const state = this.internals.setStates.get(setId);
    if (!state) return;
    const previous = state.tokens.get(tokenId);
    const position = next && this.positionIn(state, tokenId);
    if (previous === next && position === state.tokens.positionOf(tokenId))
      return;
    this.changedSetIds.add(setId);
    for (const location of this.internals.ownershipIndex.getLocations(
      tokenId,
    )) {
      this.flatPathsChanged.add(location.path);
    }
    if (!next) {
      if (!previous?.path) return;
      state.tokens = state.tokens.without(tokenId);
      this.flatPathsChanged.add(previous.path);
      state.snapshot = null;
      this.changedSetSnapshots.add(setId);
      this.ownershipChanges.push({
        kind: 'token',
        setId,
        tokenId,
        previousPath: previous.path,
      });
      this.recordTokenChange(tokenId, previous, undefined);
      return;
    }
    state.tokens = state.tokens.withEntry({
      key: tokenId,
      value: next,
      position: position!,
    });
    if (previous?.path !== undefined) this.flatPathsChanged.add(previous.path);
    if (next.path !== undefined) this.flatPathsChanged.add(next.path);
    state.snapshot = null;
    this.changedSetSnapshots.add(setId);
    if (previous?.path !== next.path) {
      this.ownershipChanges.push({
        kind: 'token',
        setId,
        tokenId,
        ...(previous?.path === undefined
          ? {}
          : { previousPath: previous.path }),
        ...(next.path === undefined ? {} : { path: next.path }),
      });
    }
    this.recordTokenChange(tokenId, previous, next);
  }

  /** Where the document holds the Token: its nested record first, as in
   * `rebuildSetState`, else its flat one. A nested key its own observer has yet
   * to note this transaction is placed when that observer runs. */
  private positionIn(state: TokenSetState, tokenId: TokenId): number {
    const { ySets, flatTokens } = this.internals;
    if (!state.nestedRanks) return flatTokens.positionOf(tokenId);
    const nested = ySets.get(state.id)?.get(SET_TOKENS) as
      Y.Map<unknown> | undefined;
    const nestedRank = nested?.has(tokenId)
      ? state.nestedRanks.get(tokenId)
      : undefined;
    return nestedRank ?? flatTokens.positionOf(tokenId);
  }

  finish(origins: readonly unknown[]): void {
    const { internals } = this;
    const ownershipStats =
      this.ownershipChanges.length > 0
        ? internals.ownershipIndex.applySetChanges(this.ownershipChanges)
        : {
            tokensVisited: 0,
            pathBucketsVisited: 0,
            entityNameBucketsVisited: 0,
            conflictBucketsVisited: 0,
          };
    for (const setId of this.changedSetSnapshots) {
      const state = internals.setStates.get(setId);
      if (state)
        internals.setSetSnapshots(
          internals
            .getSetSnapshots()
            .withEntry(setId, materializeTokenSet(state)),
        );
    }
    const flatTokensVisited = this.invalidateAllFlatCaches
      ? (internals.resolutionCache.invalidate(), 0)
      : internals.resolutionCache.refreshCachedPaths(this.flatPathsChanged);
    internals.onTokenStoreWork?.({
      shadowTokensDecoded: this.shadowTokensDecoded,
      ownershipTokensChanged: ownershipStats.tokensVisited,
      pathBucketsVisited: ownershipStats.pathBucketsVisited,
      entityNameBucketsVisited: ownershipStats.entityNameBucketsVisited,
      conflictBucketsVisited: ownershipStats.conflictBucketsVisited,
      flatTokensVisited,
    });
    // Every tick that can change the order (a Set added, removed or given a new
    // sys:index) also drops the flat caches; a Token tick keeps both.
    if (this.invalidateAllFlatCaches) internals.clearSetOrderCache();
    internals.bumpAndNotify({
      tokenChanges: this.tokenChanges,
      changedPaths: this.flatPathsChanged,
      changedSetIds: this.changedSetIds,
      resolutionContextChanged: this.resolutionContextChanged,
      origins,
    });
  }
}
