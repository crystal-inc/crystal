/**
 * Per-token write ops for `TokenStore` — set (upsert), the write preflight
 * pair, single remove, and the atomic batch remove. Free functions over
 * `TokenStoreInternals`; the facade keeps thin public delegators. Moved from
 * the facade unchanged; facade state routes through `internals`.
 */

import { deepFreeze } from '@repo/shared';
import {
  assertOptionalMatchingIdentityString,
  assertValidIdentityString,
  validateTokenPath,
} from '../validation';
import type {
  TokenBatchRemoveInput,
  TokenBatchRemoveResult,
  TokenId,
  TokenNameConflictFailure,
  TokenRemoveResult,
  TokenWriteRecord,
  TokenWriteResult,
} from '../types';
import type { InvalidTokenNameFailure } from '../conflicts';
import {
  freezeResult,
  invalidNameFailure,
  sameLocation,
  tokenNameConflictFailure,
} from '../variableStoreHelpers';
import { SET_TOKENS } from '../keys';
import { buildTokenYMap, patchTokenFields } from '../setState';
import {
  preparePersistedTokenRecord,
  type PreparedPersistedTokenRecord,
} from '../persistedVariable';
import { transact } from '../../crdt/transact';
import * as Y from 'yjs';
import type { TokenStoreInternals } from '../variableStoreInternals';
import { getTokenAtPath, getTokenLocation, getTokenYMap } from '../queries';

export function setToken(
  internals: TokenStoreInternals,
  setId: string,
  tokenId: TokenId,
  token: TokenWriteRecord,
): TokenWriteResult {
  assertValidIdentityString(setId, 'sets.id');
  assertValidIdentityString(tokenId, 'token.id');
  assertOptionalMatchingIdentityString(token.id, tokenId, 'token.id');
  assertOptionalMatchingIdentityString(token.setId, setId, 'token.setId');
  const validPath = invalidNameFailure(validateTokenPath(token.path));
  if (validPath) return validPath;
  const prepared = preparePersistedTokenRecord({ ...token, id: tokenId }, setId);
  const preflight = preflightPreparedTokenWrite(internals, setId, tokenId, prepared);
  if (!preflight.ok) return preflight;
  const ySet = internals.ySets.get(setId);
  const currentTokens = ySet?.get(SET_TOKENS) as Y.Map<Y.Map<unknown>> | undefined;
  const existing = currentTokens?.get(tokenId);
  const replacement = existing ? undefined : buildTokenYMap(prepared);
  transact(internals.ydoc, internals.origin, () => {
    if (!ySet) return;
    let yVars = currentTokens;
    if (!yVars) {
      yVars = new Y.Map<Y.Map<unknown>>();
      ySet.set(SET_TOKENS, yVars);
    }
    if (existing) {
      patchTokenFields(existing, prepared);
    } else {
      yVars.set(tokenId, replacement!);
    }
  });
  return freezeResult({ ok: true });
}

export function preflightTokenWrite(
  internals: TokenStoreInternals,
  setId: string,
  tokenId: TokenId,
  token: TokenWriteRecord,
): TokenWriteResult {
  assertValidIdentityString(setId, 'sets.id');
  assertValidIdentityString(tokenId, 'token.id');
  assertOptionalMatchingIdentityString(token.id, tokenId, 'token.id');
  assertOptionalMatchingIdentityString(token.setId, setId, 'token.setId');
  const validPath = invalidNameFailure(validateTokenPath(token.path));
  if (validPath) return validPath;
  const prepared = preparePersistedTokenRecord({ ...token, id: tokenId }, setId);
  return preflightPreparedTokenWrite(internals, setId, tokenId, prepared);
}

function preflightPreparedTokenWrite(
  internals: TokenStoreInternals,
  setId: string,
  tokenId: TokenId,
  token: PreparedPersistedTokenRecord,
):
  | { readonly ok: true }
  | TokenNameConflictFailure
  | InvalidTokenNameFailure
  | {
      readonly ok: false;
      readonly reason: 'TokenLocationConflict' | 'StaleSource' | 'DestinationMissing';
    } {
  const validPath = invalidNameFailure(validateTokenPath(token.path));
  if (validPath) return validPath;
  const located = getTokenLocation(internals, tokenId);
  if (located.kind === 'TokenLocationConflict') {
    return freezeResult({ ok: false, reason: 'TokenLocationConflict' });
  }
  if (
    located.kind === 'Found' &&
    (located.location.setId !== setId || located.location.path !== token.path)
  ) {
    return freezeResult({ ok: false, reason: 'StaleSource' });
  }
  if (!internals.ySets.has(setId)) return freezeResult({ ok: false, reason: 'DestinationMissing' });
  const path = getTokenAtPath(internals, setId, token.path);
  if (path.kind === 'TokenNameConflict') {
    if (located.kind !== 'Found' || !path.conflictingIds.includes(tokenId)) {
      return tokenNameConflictFailure(path.conflictingIds);
    }
  }
  if (path.kind === 'Found' && path.tokenId !== tokenId) {
    return tokenNameConflictFailure([path.tokenId]);
  }
  return freezeResult({ ok: true });
}

export function removeToken(
  internals: TokenStoreInternals,
  tokenId: TokenId,
): TokenRemoveResult {
  assertValidIdentityString(tokenId, 'token.id');
  const location = getTokenLocation(internals, tokenId);
  if (location.kind !== 'Found') return location;
  transact(internals.ydoc, internals.origin, () => {
    const ySet = internals.ySets.get(location.location.setId);
    const yVars = ySet?.get(SET_TOKENS) as Y.Map<Y.Map<unknown>> | undefined;
    yVars?.delete(tokenId);
  });
  return location;
}

export function removeTokensBatch(
  internals: TokenStoreInternals,
  inputs: readonly TokenBatchRemoveInput[],
): TokenBatchRemoveResult {
  const seen = new Set<TokenId>();
  const plan: Array<{
    readonly input: TokenBatchRemoveInput;
    readonly tokens: Y.Map<Y.Map<unknown>>;
  }> = [];
  for (const input of inputs) {
    assertValidIdentityString(input.tokenId, 'token.id');
    assertValidIdentityString(input.expectedLocation.setId, 'sets.id');
    if (seen.has(input.tokenId))
      return freezeResult({ ok: false, reason: 'DuplicateToken' });
    seen.add(input.tokenId);
    const located = getTokenLocation(internals, input.tokenId);
    if (located.kind === 'Missing') return freezeResult({ ok: false, reason: 'Missing' });
    if (located.kind === 'TokenLocationConflict') {
      return freezeResult({ ok: false, reason: 'TokenLocationConflict' });
    }
    if (!sameLocation(located.location, input.expectedLocation)) {
      return freezeResult({ ok: false, reason: 'StaleSource' });
    }
    const tokens = getTokenYMap(internals, located.location.setId);
    if (!tokens?.has(input.tokenId))
      return freezeResult({ ok: false, reason: 'StaleSource' });
    plan.push({
      input: deepFreeze(structuredClone(input)),
      tokens,
    });
  }
  transact(internals.ydoc, internals.origin, () => {
    for (const item of plan) item.tokens.delete(item.input.tokenId);
  });
  return deepFreeze({
    ok: true,
    removed: plan.map(({ input }) => input),
  });
}
