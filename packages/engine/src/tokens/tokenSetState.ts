/**
 * Per-set shadow state for `TokenStore`: the `TokenSetState` record plus
 * the three pure helpers that rebuild it from a Y.Map, project its ownership
 * source, and materialize its immutable snapshot. Shared by the facade
 * constructor (initial hydration) and the `onSetsChanged` observer (per-tick
 * rebuild) so the shadow shape lives in ONE place.
 */

import type * as Y from 'yjs';
import { deepFreeze } from '@repo/shared';
import type { MaterializedToken, MaterializedTokenSet, TokenId } from './types';
import { assertMatchingIdentityString, assertValidSetName } from './validation';
import { SYS_ID, SYS_NAME } from './keys';
import { decodePersistedTokenRecord } from './persistedToken';
import {
  PersistentPositionedMap,
  type PositionedEntry,
} from '../collections/PersistentPositionedMap';
import type { FlatTokenState } from './flatTokenState';
import { KeyRanks } from './tokenPositions';
import type { SetOwnershipSource } from './NameOwnershipIndex';
import { readCanonicalTokenSetTokens } from './persistedEntityValidation';

export interface TokenSetState {
  readonly id: string;
  name: string;
  /** In document order (see `tokenPositions.ts`), whatever was written last. */
  tokens: PersistentPositionedMap<TokenId, MaterializedToken>;
  /** Key order of the legacy nested map; null while it never held a Token. */
  nestedRanks: KeyRanks | null;
  snapshot: MaterializedTokenSet | null;
}

/**
 * Rebuild one Set's state from its record plus its flat members.
 *
 * Tokens are the legacy nested ones (in their map's order) followed by the
 * flat records whose `setId` is this Set. One id held both nested here and as
 * a flat member of this same Set resolves to the flat record: the layout
 * every write since the flat root lands in. (A nested copy in a DIFFERENT
 * Set is still a second location and surfaces as `TokenLocationConflict`.)
 */
export function rebuildSetState(
  ySet: Y.Map<unknown>,
  setId: string,
  flatTokens: FlatTokenState,
): TokenSetState {
  const yTokens = readCanonicalTokenSetTokens(ySet);
  assertMatchingIdentityString(ySet.get(SYS_ID), setId, 'sets.id');
  const name = ySet.get(SYS_NAME);
  assertValidSetName(name, 'sets.name');
  const nestedRanks = yTokens._map.size > 0 ? KeyRanks.of(yTokens) : null;
  const flatMembers = flatTokens.membersOf(setId);
  const entries: PositionedEntry<TokenId, MaterializedToken>[] = [];
  yTokens.forEach((yToken, rawTokenId) => {
    const key = rawTokenId as TokenId;
    entries.push({
      key,
      value: flatMembers?.get(key) ?? decodeNestedToken(yToken, setId, key),
      position: nestedRanks!.get(key)!,
    });
  });
  for (const [key, value] of flatMembers ?? [])
    if (!yTokens.has(key))
      entries.push({ key, value, position: flatTokens.positionOf(key) });
  // Already in order unless a Token joined this Set after a newer one.
  entries.sort((left, right) => left.position - right.position);
  return {
    id: setId,
    name,
    tokens: PersistentPositionedMap.from(entries),
    nestedRanks,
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

export function materializeTokenSet(
  state: TokenSetState,
): MaterializedTokenSet {
  if (state.snapshot) return state.snapshot;
  state.snapshot = Object.freeze({
    id: state.id,
    name: state.name,
    tokens: state.tokens,
  });
  return state.snapshot;
}
