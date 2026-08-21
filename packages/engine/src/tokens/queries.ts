/**
 * Read-projection + pure-derive helpers for `TokenStore`. Free functions over
 * `TokenStoreInternals` that answer token-location / path / conflict
 * queries off the ownership index + set-state shadow, read a set's status, and
 * allocate/choose token identities. No Y.Doc mutation. Consumed by the facade
 * (thin public delegators) AND by the CRUD ops. Moved from the facade unchanged.
 */

import { compareCodeUnits, type TokenNameConflictState } from './conflicts';
import type {
  MaterializedToken,
  TokenSetStatus,
  TokenId,
  TokenIdentityPolicy,
  TokenLocation,
  TokenLocationResult,
  TokenPathResult,
} from './types';
import { TokenDataValidationError } from './validation';
import { allocateTokenIds } from './identity';
import { SET_TOKENS } from './keys';
import { isTokenSetStatus } from './preparedEntities';
import type * as Y from 'yjs';
import type { TokenStoreInternals } from './tokenStoreInternals';
import { deriveActiveTokenThemeSetStatuses } from './tokenThemeStatus';

export function getTokenLocation(
  internals: TokenStoreInternals,
  tokenId: TokenId,
): TokenLocationResult {
  const locations = internals.ownershipIndex.getLocations(tokenId);
  if (locations.length === 0) return Object.freeze({ kind: 'Missing', tokenId });
  if (locations.length === 1) {
    return Object.freeze({
      kind: 'Found',
      tokenId,
      location: locations[0]!,
    });
  }
  return Object.freeze({
    kind: 'TokenLocationConflict',
    tokenId,
    locations,
  });
}

export function getTokenLocationConflicts(
  internals: TokenStoreInternals,
): readonly Extract<TokenLocationResult, { readonly kind: 'TokenLocationConflict' }>[] {
  const conflicts: Extract<
    TokenLocationResult,
    { readonly kind: 'TokenLocationConflict' }
  >[] = [];
  for (const tokenId of [...internals.ownershipIndex.tokenIds()].sort(compareCodeUnits)) {
    const result = getTokenLocation(internals, tokenId);
    if (result.kind === 'TokenLocationConflict') conflicts.push(result);
  }
  return Object.freeze(conflicts);
}

export function getTokenAtPath(
  internals: TokenStoreInternals,
  setId: string,
  path: string,
): TokenPathResult {
  const tokenIds = internals.ownershipIndex.getPathOwners(setId, path);
  if (tokenIds.length === 0) return Object.freeze({ kind: 'Missing', setId, path });
  if (tokenIds.length === 1) {
    const tokenId = tokenIds[0];
    if (tokenId) return Object.freeze({ kind: 'Found', setId, path, tokenId });
  }
  return Object.freeze({
    kind: 'TokenNameConflict',
    setId,
    path,
    conflictingIds: tokenIds,
  });
}

export function getTokenNameConflicts(
  internals: TokenStoreInternals,
): readonly Extract<TokenPathResult, { readonly kind: 'TokenNameConflict' }>[] {
  const conflicts: Extract<TokenPathResult, { readonly kind: 'TokenNameConflict' }>[] = [];
  for (const setId of [...internals.ownershipIndex.getPathIndex().keys()].sort(compareCodeUnits)) {
    const paths = internals.ownershipIndex.getPathIndex().get(setId);
    if (!paths) continue;
    for (const path of [...paths.keys()].sort(compareCodeUnits)) {
      const result = getTokenAtPath(internals, setId, path);
      if (result.kind === 'TokenNameConflict') conflicts.push(result);
    }
  }
  return Object.freeze(conflicts);
}

export function getNameConflicts(
  internals: TokenStoreInternals,
): readonly TokenNameConflictState[] {
  return internals.ownershipIndex.getConflicts();
}

export function getTokenLocationIndex(
  internals: TokenStoreInternals,
): ReadonlyMap<TokenId, readonly TokenLocation[]> {
  return internals.ownershipIndex.getLocationIndex();
}

export function getTokenPathIndex(
  internals: TokenStoreInternals,
): ReadonlyMap<string, ReadonlyMap<string, readonly TokenId[]>> {
  return internals.ownershipIndex.getPathIndex();
}

export function getToken(
  internals: TokenStoreInternals,
  tokenId: TokenId,
): MaterializedToken | undefined {
  const location = getTokenLocation(internals, tokenId);
  if (location.kind !== 'Found') return undefined;
  return internals.setStates.get(location.location.setId)?.tokens.get(tokenId);
}

export function getTokenYMap(
  internals: TokenStoreInternals,
  setId: string,
): Y.Map<Y.Map<unknown>> | undefined {
  return internals.ySets.get(setId)?.get(SET_TOKENS) as Y.Map<Y.Map<unknown>> | undefined;
}

export function getTokenSetStatus(internals: TokenStoreInternals, id: string): TokenSetStatus {
  const themed = deriveActiveTokenThemeSetStatuses(
    internals.setStates.keys(),
    internals.getActiveTokenThemesShadow().entries(),
    (themeId) => internals.getTokenThemeShadow().get(themeId),
    (groupId) => internals.getTokenThemeGroupShadow().get(groupId),
  );
  if (themed) return themed.get(id) ?? 'disabled';
  return getManualTokenSetStatus(internals, id);
}

export function getManualTokenSetStatus(
  internals: TokenStoreInternals,
  id: string,
): TokenSetStatus {
  const status = internals.ySetStatuses.get(id);
  if (status === undefined) return 'enabled';
  if (!isTokenSetStatus(status)) {
    throw new TokenDataValidationError({
      reason: 'InvalidRelation',
      field: 'setStatuses.status',
      value: String(status),
    });
  }
  return status;
}

export function allocateTokenIdentities(
  internals: TokenStoreInternals,
  count: number,
): readonly TokenId[] {
  return allocateTokenIds(
    count,
    internals.ownershipIndex.tokenIds(),
    internals.tokenIdGenerator,
  );
}

export function chooseTokenIdentity(
  internals: TokenStoreInternals,
  tokenId: TokenId,
  policy: TokenIdentityPolicy,
): TokenId {
  return policy === 'preserve' ? tokenId : allocateTokenIdentities(internals, 1)[0]!;
}
