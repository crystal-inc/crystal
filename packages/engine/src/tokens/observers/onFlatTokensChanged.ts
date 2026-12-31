/**
 * The flat-tokens observer for `TokenStore`. One `observeDeep` batch over the
 * flat root (`TOKENS_ROOT`) names the token records that were added, removed,
 * replaced or edited. For each, the decoded record replaces its entry in
 * `FlatTokenState`, and every Set it left or joined is reconciled through the
 * shared `TokenShadowBatch`: a change of `setId` is a MOVE, published as a
 * removal from one Set and an addition to the other, exactly as the
 * nested-layout delete + insert used to be.
 */

import type * as Y from 'yjs';
import type { MaterializedToken, TokenId } from '../types';
import { SET_TOKENS } from '../keys';
import { FlatTokenState } from '../flatTokenState';
import { decodeNestedToken } from '../tokenSetState';
import type { TokenStoreInternals } from '../tokenStoreInternals';
import { TokenShadowBatch } from './tokenShadowBatch';

export function onFlatTokensChanged(
  internals: TokenStoreInternals,
  events: Y.YEvent<Y.AbstractType<unknown>>[],
): void {
  const changedIds = new Set<TokenId>();
  for (const event of events) {
    if (event.target === internals.yTokens) {
      internals.flatTokens.noteKeys(
        (event as Y.YMapEvent<Y.Map<unknown>>).keysChanged,
      );
      for (const key of event.changes.keys.keys())
        changedIds.add(key as TokenId);
    } else if (event.path.length > 0) {
      changedIds.add(String(event.path[0]) as TokenId);
    }
  }

  const batch = new TokenShadowBatch(internals);
  for (const tokenId of changedIds) {
    const next = FlatTokenState.decode(internals.yTokens, tokenId);
    if (next) batch.shadowTokensDecoded += 1;
    const previous = internals.flatTokens.put(tokenId, next);
    const affectedSetIds = new Set<string>();
    if (previous?.setId !== undefined) affectedSetIds.add(previous.setId);
    if (next?.setId !== undefined) affectedSetIds.add(next.setId);
    for (const setId of affectedSetIds) {
      batch.setToken(
        setId,
        tokenId,
        next?.setId === setId
          ? next
          : legacyNestedToken(internals, batch, setId, tokenId),
      );
    }
  }

  batch.finish(events.map((event) => event.transaction.origin));
}

/** A legacy nested copy left behind in a Set the flat record no longer names. */
function legacyNestedToken(
  internals: TokenStoreInternals,
  batch: TokenShadowBatch,
  setId: string,
  tokenId: TokenId,
): MaterializedToken | undefined {
  const yTokens = internals.ySets.get(setId)?.get(SET_TOKENS) as
    Y.Map<Y.Map<unknown>> | undefined;
  const yToken = yTokens?.get(tokenId);
  if (!yToken) return undefined;
  batch.shadowTokensDecoded += 1;
  return decodeNestedToken(yToken, setId, tokenId);
}
