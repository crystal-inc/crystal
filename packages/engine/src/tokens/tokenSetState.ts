/**
 * Per-set shadow state for `TokenStore`: the `TokenSetState` record plus
 * the three pure helpers that rebuild it from a Y.Map, project its ownership
 * source, and materialize its immutable snapshot. Shared by the facade
 * constructor (initial hydration) and the `onSetsChanged` observer (per-tick
 * rebuild) so the shadow shape lives in ONE place.
 */

import type * as Y from 'yjs';
import { deepFreeze } from '@repo/shared';
import type {
  MaterializedToken,
  MaterializedTokenSet,
  TokenId,
} from './types';
import { assertMatchingIdentityString, assertValidSetName } from './validation';
import { SYS_ID, SYS_NAME } from './keys';
import { decodePersistedTokenRecord } from './persistedToken';
import {
  persistentOrderedMapFrom,
  PersistentOrderedMap,
} from '../collections/PersistentOrderedMap';
import type { SetOwnershipSource } from './NameOwnershipIndex';
import { readCanonicalTokenSetTokens } from './persistedEntityValidation';

export interface TokenSetState {
  readonly id: string;
  name: string;
  tokens: PersistentOrderedMap<TokenId, MaterializedToken>;
  snapshot: MaterializedTokenSet | null;
}

/**
 * Rebuild one Set's state from its record plus its flat members.
 *
 * Tokens are the legacy nested ones (in their map's order) followed by the
 * flat records whose `setId` is this Set. One id held both nested here and as
 * a flat member of this same Set resolves to the flat record — the layout
 * every write since the flat root lands in. (A nested copy in a DIFFERENT
 * Set is still a second location and surfaces as `TokenLocationConflict`.)
 */
export function rebuildSetState(
  ySet: Y.Map<unknown>,
  setId: string,
  flatMembers?: ReadonlyMap<TokenId, MaterializedToken>,
): TokenSetState {
  const yTokens = readCanonicalTokenSetTokens(ySet);
  assertMatchingIdentityString(ySet.get(SYS_ID), setId, 'sets.id');
  const name = ySet.get(SYS_NAME);
  assertValidSetName(name, 'sets.name');
  const tokens = new Map<TokenId, MaterializedToken>();
  yTokens.forEach((yToken, rawTokenId) => {
    const tokenId = rawTokenId as TokenId;
    tokens.set(tokenId, decodeNestedToken(yToken, setId, tokenId));
  });
  for (const [tokenId, token] of flatMembers ?? []) tokens.set(tokenId, token);
  return {
    id: setId,
    name,
    tokens: persistentOrderedMapFrom(tokens),
    snapshot: null,
  };
}

export function decodeNestedToken(
  yToken: Y.Map<unknown>,
  setId: string,
  tokenId: TokenId,
): MaterializedToken {
  return deepFreeze(
    decodePersistedTokenRecord(yToken, {
      setId,
      tokenId,
    }),
  ) as MaterializedToken;
}

export function ownershipSource(state: TokenSetState): SetOwnershipSource {
  const tokens = new Map<TokenId, string>();
  for (const [tokenId, token] of state.tokens) {
    if (token.path !== undefined) tokens.set(tokenId, token.path);
  }
  return { name: state.name, tokens };
}

export function materializeTokenSet(state: TokenSetState): MaterializedTokenSet {
  if (state.snapshot) return state.snapshot;
  state.snapshot = Object.freeze({
    id: state.id,
    name: state.name,
    tokens: state.tokens,
  });
  return state.snapshot;
}
