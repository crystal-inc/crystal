/**
 * The `sets` observer for `TokenStore` — the worst-coupled of the five. Walks
 * one `observeDeep` batch over `ySets` (set add/remove/reorder, set-field edits,
 * and per-token edits at every path depth), reconciles the per-set shadow +
 * snapshots + the ownership/dependency indexes, refreshes (or invalidates) the
 * resolution caches, and finally emits one accumulated change through the
 * facade's `bumpAndNotify`. Moved WHOLE from the facade — logic unchanged; only
 * facade-state access is routed through `internals`.
 */

import * as Y from 'yjs';
import { deepFreeze } from '@repo/shared';
import type { MaterializedToken, TokenId } from '../types';
import { SET_TOKENS, SYS_INDEX, SYS_NAME } from '../keys';
import { assertValidSetName } from '../validation';
import { decodePersistedTokenRecord } from '../persistedVariable';
import type { SetOwnershipChange } from '../NameOwnershipIndex';
import type { MutableTokenRecordChange } from '../storeChanges';
import { materializeTokenSet, ownershipSource, rebuildSetState } from '../variableSetState';
import type { TokenStoreInternals } from '../variableStoreInternals';

export function onSetsChanged(
  internals: TokenStoreInternals,
  events: Y.YEvent<Y.AbstractType<unknown>>[],
): void {
  const ownershipChanges: SetOwnershipChange[] = [];
  const changedSetSnapshots = new Set<string>();
  const changedSetIds = new Set<string>();
  const flatPathsChanged = new Set<string>();
  const tokenChanges: MutableTokenRecordChange[] = [];
  let invalidateAllFlatCaches = false;
  let resolutionContextChanged = false;
  let shadowTokensDecoded = 0;
  const recordTokenChange = (
    tokenId: TokenId,
    previous: MaterializedToken | undefined,
    current: MaterializedToken | undefined,
  ): void => {
    if (previous) internals.dependencyIndex.remove(previous);
    if (current) {
      internals.dependencyIndex.upsert(internals.previewStore.getEffective(current));
    }
    tokenChanges.push({
      tokenId,
      hadPrevious: previous !== undefined,
      ...(previous?.setId === undefined ? {} : { previousSetId: previous.setId }),
      ...(previous?.path === undefined ? {} : { previousPath: previous.path }),
      hasCurrent: current !== undefined,
      ...(current?.setId === undefined ? {} : { setId: current.setId }),
      ...(current?.path === undefined ? {} : { path: current.path }),
    });
  };
  for (const event of events) {
    if (event.target === internals.ySets) {
      invalidateAllFlatCaches = true;
      resolutionContextChanged = true;
      for (const [key, change] of event.changes.keys) {
        const previous = internals.setStates.get(key);
        changedSetIds.add(key);
        if (previous) ownershipChanges.push({ kind: 'remove', setId: key });
        if (change.action === 'delete') {
          if (previous) {
            for (const [tokenId, token] of previous.tokens) {
              flatPathsChanged.add(token.path);
              recordTokenChange(tokenId, token, undefined);
            }
          }
          internals.setStates.delete(key);
          internals.setSetSnapshots(internals.getSetSnapshots().without(key));
          continue;
        }
        const ySet = internals.ySets.get(key);
        if (!ySet) continue;
        const next = rebuildSetState(ySet, key);
        shadowTokensDecoded += next.tokens.size;
        internals.setStates.set(key, next);
        changedSetSnapshots.add(key);
        const tokenIds = new Set<TokenId>([
          ...(previous?.tokens.keys() ?? []),
          ...next.tokens.keys(),
        ]);
        for (const tokenId of tokenIds) {
          const before = previous?.tokens.get(tokenId);
          const after = next.tokens.get(tokenId);
          if (before?.path !== undefined) flatPathsChanged.add(before.path);
          if (after?.path !== undefined) flatPathsChanged.add(after.path);
          recordTokenChange(tokenId, before, after);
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
    const state = internals.setStates.get(setId);
    const ySet = internals.ySets.get(setId);
    if (!state || !ySet) continue;
    changedSetIds.add(setId);

    if (event.path.length === 1) {
      for (const key of event.changes.keys.keys()) {
        if (key === SYS_NAME) {
          const name = ySet.get(SYS_NAME);
          assertValidSetName(name, 'sets.name');
          if (name !== state.name) {
            state.name = name;
            state.snapshot = null;
            changedSetSnapshots.add(setId);
            ownershipChanges.push({ kind: 'name', setId, name });
          }
        } else if (key === SYS_INDEX) {
          invalidateAllFlatCaches = true;
          resolutionContextChanged = true;
        } else if (key === SET_TOKENS) {
          invalidateAllFlatCaches = true;
          resolutionContextChanged = true;
          ownershipChanges.push({ kind: 'remove', setId });
          const previousTokens = state.tokens;
          const next = rebuildSetState(ySet, setId);
          shadowTokensDecoded += next.tokens.size;
          internals.setStates.set(setId, next);
          changedSetSnapshots.add(setId);
          const tokenIds = new Set<TokenId>([
            ...previousTokens.keys(),
            ...next.tokens.keys(),
          ]);
          for (const tokenId of tokenIds) {
            const before = previousTokens.get(tokenId);
            const after = next.tokens.get(tokenId);
            if (before?.path !== undefined) flatPathsChanged.add(before.path);
            if (after?.path !== undefined) flatPathsChanged.add(after.path);
            recordTokenChange(tokenId, before, after);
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

    if (String(event.path[1]) !== SET_TOKENS) continue;
    const yTokens = ySet.get(SET_TOKENS) as Y.Map<Y.Map<unknown>> | undefined;
    if (!yTokens) continue;

    if (event.path.length === 2) {
      for (const [rawTokenId, change] of event.changes.keys) {
        const tokenId = rawTokenId as TokenId;
        for (const location of internals.ownershipIndex.getLocations(tokenId)) {
          flatPathsChanged.add(location.path);
        }
        const previous = state.tokens.get(tokenId);
        if (change.action === 'delete') {
          if (!previous?.path) continue;
          state.tokens = state.tokens.without(tokenId);
          flatPathsChanged.add(previous.path);
          state.snapshot = null;
          changedSetSnapshots.add(setId);
          ownershipChanges.push({
            kind: 'token',
            setId,
            tokenId,
            previousPath: previous.path,
          });
          recordTokenChange(tokenId, previous, undefined);
          continue;
        }
        const yToken = yTokens.get(tokenId);
        if (!yToken) continue;
        const token = deepFreeze(
          decodePersistedTokenRecord(yToken, {
            setId,
            tokenId,
          }),
        ) as MaterializedToken;
        shadowTokensDecoded += 1;
        state.tokens = state.tokens.withEntry(tokenId, token);
        if (previous?.path !== undefined) flatPathsChanged.add(previous.path);
        if (token.path !== undefined) flatPathsChanged.add(token.path);
        state.snapshot = null;
        changedSetSnapshots.add(setId);
        if (previous?.path !== token.path) {
          ownershipChanges.push({
            kind: 'token',
            setId,
            tokenId,
            ...(previous?.path === undefined ? {} : { previousPath: previous.path }),
            ...(token.path === undefined ? {} : { path: token.path }),
          });
        }
        recordTokenChange(tokenId, previous, token);
      }
      continue;
    }

    const tokenId = String(event.path[2]) as TokenId;
    for (const location of internals.ownershipIndex.getLocations(tokenId)) {
      flatPathsChanged.add(location.path);
    }
    const yToken = yTokens.get(tokenId);
    if (!yToken) continue;
    const previous = state.tokens.get(tokenId);
    const token = deepFreeze(
      decodePersistedTokenRecord(yToken, {
        setId,
        tokenId,
      }),
    ) as MaterializedToken;
    shadowTokensDecoded += 1;
    state.tokens = state.tokens.withEntry(tokenId, token);
    if (previous?.path !== undefined) flatPathsChanged.add(previous.path);
    if (token.path !== undefined) flatPathsChanged.add(token.path);
    state.snapshot = null;
    changedSetSnapshots.add(setId);
    if (previous?.path !== token.path) {
      ownershipChanges.push({
        kind: 'token',
        setId,
        tokenId,
        ...(previous?.path === undefined ? {} : { previousPath: previous.path }),
        ...(token.path === undefined ? {} : { path: token.path }),
      });
    }
    recordTokenChange(tokenId, previous, token);
  }

  const ownershipStats =
    ownershipChanges.length > 0
      ? internals.ownershipIndex.applySetChanges(ownershipChanges)
      : {
          tokensVisited: 0,
          pathBucketsVisited: 0,
          entityNameBucketsVisited: 0,
          conflictBucketsVisited: 0,
        };
  for (const setId of changedSetSnapshots) {
    const state = internals.setStates.get(setId);
    if (state)
      internals.setSetSnapshots(
        internals.getSetSnapshots().withEntry(setId, materializeTokenSet(state)),
      );
  }
  const flatTokensVisited = invalidateAllFlatCaches
    ? (internals.resolutionCache.invalidate(), 0)
    : internals.resolutionCache.refreshCachedPaths(flatPathsChanged);
  internals.onTokenStoreWork?.({
    shadowTokensDecoded,
    ownershipTokensChanged: ownershipStats.tokensVisited,
    pathBucketsVisited: ownershipStats.pathBucketsVisited,
    entityNameBucketsVisited: ownershipStats.entityNameBucketsVisited,
    conflictBucketsVisited: ownershipStats.conflictBucketsVisited,
    flatTokensVisited,
  });
  // `observeDeep` fires for both set-level changes (add/remove, sys:index)
  // and token-level changes. Invalidate set-order + caches on every tick.
  internals.clearSetOrderCache();
  internals.bumpAndNotify({
    tokenChanges,
    changedPaths: flatPathsChanged,
    changedSetIds,
    resolutionContextChanged,
    origins: events.map((event) => event.transaction.origin),
  });
}
