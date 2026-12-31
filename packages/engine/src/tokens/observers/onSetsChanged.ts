/**
 * The `sets` observer for `TokenStore`. Walks one `observeDeep` batch over
 * `ySets` (set add/remove/reorder, set-field edits, and edits to a Set's
 * LEGACY nested tokens at every path depth), reconciles the per-set shadow
 * through a `TokenShadowBatch`, and emits one accumulated change.
 *
 * A Set's tokens are its nested records plus the flat records naming it
 * (`FlatTokenState`); where one id is both, the flat record wins. Flat-record
 * edits arrive through `onFlatTokensChanged` instead.
 */

import type * as Y from 'yjs';
import type { MaterializedToken, TokenId } from '../types';
import { SET_TOKENS, SYS_INDEX, SYS_NAME } from '../keys';
import { assertValidSetName } from '../validation';
import {
  decodeNestedToken,
  ownershipSource,
  rebuildSetState,
} from '../tokenSetState';
import { KeyRanks } from '../tokenPositions';
import type { TokenStoreInternals } from '../tokenStoreInternals';
import { TokenShadowBatch } from './tokenShadowBatch';

export function onSetsChanged(
  internals: TokenStoreInternals,
  events: Y.YEvent<Y.AbstractType<unknown>>[],
): void {
  const batch = new TokenShadowBatch(internals);
  const replaceSetState = (setId: string, ySet: Y.Map<unknown>): void => {
    const previous = internals.setStates.get(setId);
    if (previous) batch.ownershipChanges.push({ kind: 'remove', setId });
    const next = rebuildSetState(ySet, setId, internals.flatTokens);
    batch.shadowTokensDecoded += next.tokens.size;
    internals.setStates.set(setId, next);
    batch.changedSetSnapshots.add(setId);
    const tokenIds = new Set<TokenId>([
      ...(previous?.tokens.keys() ?? []),
      ...next.tokens.keys(),
    ]);
    for (const tokenId of tokenIds) {
      const before = previous?.tokens.get(tokenId);
      const after = next.tokens.get(tokenId);
      if (before?.path !== undefined) batch.flatPathsChanged.add(before.path);
      if (after?.path !== undefined) batch.flatPathsChanged.add(after.path);
      batch.recordTokenChange(tokenId, before, after);
    }
    batch.ownershipChanges.push({
      kind: 'add',
      setId,
      ...ownershipSource(next),
    });
  };
  /** The token `tokenId` resolves to in Set `setId` once its nested record changed. */
  const resolveAfterNestedChange = (
    setId: string,
    tokenId: TokenId,
    yTokens: Y.Map<Y.Map<unknown>>,
  ): MaterializedToken | undefined => {
    const flat = internals.flatTokens.membersOf(setId)?.get(tokenId);
    if (flat) return flat;
    const yToken = yTokens.get(tokenId);
    if (!yToken) return undefined;
    batch.shadowTokensDecoded += 1;
    return decodeNestedToken(yToken, setId, tokenId);
  };

  for (const event of events) {
    if (event.target === internals.ySets) {
      batch.invalidateAllFlatCaches = true;
      batch.resolutionContextChanged = true;
      for (const [key, change] of event.changes.keys) {
        const previous = internals.setStates.get(key);
        batch.changedSetIds.add(key);
        if (change.action === 'delete') {
          if (previous) {
            batch.ownershipChanges.push({ kind: 'remove', setId: key });
            for (const [tokenId, token] of previous.tokens) {
              batch.flatPathsChanged.add(token.path);
              batch.recordTokenChange(tokenId, token, undefined);
            }
          }
          internals.setStates.delete(key);
          internals.setSetSnapshots(internals.getSetSnapshots().without(key));
          continue;
        }
        const ySet = internals.ySets.get(key);
        if (!ySet) {
          if (previous)
            batch.ownershipChanges.push({ kind: 'remove', setId: key });
          continue;
        }
        replaceSetState(key, ySet);
      }
      continue;
    }

    const setId = String(event.path[0]);
    const state = internals.setStates.get(setId);
    const ySet = internals.ySets.get(setId);
    if (!state || !ySet) continue;
    batch.changedSetIds.add(setId);

    if (event.path.length === 1) {
      for (const key of event.changes.keys.keys()) {
        if (key === SYS_NAME) {
          const name = ySet.get(SYS_NAME);
          assertValidSetName(name, 'sets.name');
          if (name !== state.name) {
            state.name = name;
            state.snapshot = null;
            batch.changedSetSnapshots.add(setId);
            batch.ownershipChanges.push({ kind: 'name', setId, name });
          }
        } else if (key === SYS_INDEX) {
          batch.invalidateAllFlatCaches = true;
          batch.resolutionContextChanged = true;
        } else if (key === SET_TOKENS) {
          batch.invalidateAllFlatCaches = true;
          batch.resolutionContextChanged = true;
          replaceSetState(setId, ySet);
        }
      }
      continue;
    }

    if (String(event.path[1]) !== SET_TOKENS) continue;
    const yTokens = ySet.get(SET_TOKENS) as Y.Map<Y.Map<unknown>> | undefined;
    if (!yTokens) continue;

    if (event.path.length === 2) {
      (state.nestedRanks ??= new KeyRanks()).note(
        (event as Y.YMapEvent<Y.Map<unknown>>).keysChanged,
      );
      for (const rawTokenId of event.changes.keys.keys()) {
        const tokenId = rawTokenId as TokenId;
        batch.setToken(
          setId,
          tokenId,
          resolveAfterNestedChange(setId, tokenId, yTokens),
        );
      }
      continue;
    }

    const tokenId = String(event.path[2]) as TokenId;
    if (!yTokens.has(tokenId)) continue;
    batch.setToken(
      setId,
      tokenId,
      resolveAfterNestedChange(setId, tokenId, yTokens),
    );
  }

  batch.finish(events.map((event) => event.transaction.origin));
}
