/**
 * Cross-set move + duplicate ops for `TokenStore` — move a token to a new
 * set/path, duplicate one as a fresh identity, and the atomic batch duplicate.
 * Free functions over `TokenStoreInternals`; the facade keeps thin public
 * delegators. Moved from the facade unchanged; facade state routes through
 * `internals`.
 */

import { deepFreeze } from '@repo/shared';
import { assertValidIdentityString, validateTokenPath } from '../validation';
import type {
  TokenBatchDuplicateInput,
  TokenBatchDuplicateResult,
  TokenDuplicateInput,
  TokenDuplicateResult,
  TokenId,
  TokenLocation,
  TokenMoveInput,
  TokenMoveResult,
} from '../types';
import { compareCodeUnits } from '../conflicts';
import {
  framedLocation,
  freezeResult,
  invalidNameFailure,
  sameLocation,
  tokenNameConflictFailure,
} from '../variableStoreHelpers';
import { buildTokenYMap } from '../setState';
import {
  decodePersistedTokenRecord,
  preparePersistedTokenRecord,
} from '../persistedVariable';
import { transact } from '../../crdt/transact';
import type * as Y from 'yjs';
import type { TokenStoreInternals } from '../variableStoreInternals';
import {
  allocateTokenIdentities,
  getTokenAtPath,
  getTokenLocation,
  getTokenYMap,
} from '../queries';

export function moveToken(
  internals: TokenStoreInternals,
  input: TokenMoveInput,
): TokenMoveResult {
  assertValidIdentityString(input.tokenId, 'token.id');
  assertValidIdentityString(input.expectedSource.setId, 'sets.id');
  assertValidIdentityString(input.destination.setId, 'sets.id');
  const located = getTokenLocation(internals, input.tokenId);
  if (located.kind === 'Missing') return freezeResult({ ok: false, reason: 'Missing' });
  if (located.kind === 'TokenLocationConflict') {
    return freezeResult({ ok: false, reason: 'TokenLocationConflict' });
  }
  const validPath = invalidNameFailure(validateTokenPath(input.destination.path));
  if (validPath) return validPath;
  if (!sameLocation(located.location, input.expectedSource)) {
    return freezeResult({ ok: false, reason: 'StaleSource' });
  }
  const sourceTokens = getTokenYMap(internals, located.location.setId);
  const destinationTokens = getTokenYMap(internals, input.destination.setId);
  if (!sourceTokens?.has(input.tokenId))
    return freezeResult({ ok: false, reason: 'StaleSource' });
  if (!destinationTokens) return freezeResult({ ok: false, reason: 'DestinationMissing' });
  const destinationPath = getTokenAtPath(internals, input.destination.setId, input.destination.path);
  if (destinationPath.kind === 'TokenNameConflict') {
    return tokenNameConflictFailure(destinationPath.conflictingIds);
  }
  if (destinationPath.kind === 'Found' && destinationPath.tokenId !== input.tokenId) {
    return tokenNameConflictFailure([destinationPath.tokenId]);
  }

  const sourceRecord = sourceTokens.get(input.tokenId)!;
  const decoded = decodePersistedTokenRecord(sourceRecord, {
    setId: located.location.setId,
    tokenId: input.tokenId,
  });
  const prepared = preparePersistedTokenRecord(
    {
      ...decoded,
      id: input.tokenId,
      path: input.destination.path,
      name: input.destination.path,
    },
    input.destination.setId,
  );
  const replacement = buildTokenYMap(prepared);
  transact(internals.ydoc, internals.origin, () => {
    sourceTokens.delete(input.tokenId);
    destinationTokens.set(input.tokenId, replacement);
  });
  return freezeResult({ ok: true, location: { ...input.destination } });
}

export function duplicateTokenAsNew(
  internals: TokenStoreInternals,
  input: TokenDuplicateInput,
): TokenDuplicateResult {
  assertValidIdentityString(input.tokenId, 'token.id');
  assertValidIdentityString(input.destination.setId, 'sets.id');
  const located = getTokenLocation(internals, input.tokenId);
  if (located.kind === 'Missing') return freezeResult({ ok: false, reason: 'Missing' });
  if (located.kind === 'TokenLocationConflict') {
    return freezeResult({ ok: false, reason: 'TokenLocationConflict' });
  }
  const validPath = invalidNameFailure(validateTokenPath(input.destination.path));
  if (validPath) return validPath;
  const source = getTokenYMap(internals, located.location.setId)?.get(input.tokenId);
  const destination = getTokenYMap(internals, input.destination.setId);
  if (!source || !destination) return freezeResult({ ok: false, reason: 'DestinationMissing' });
  const destinationPath = getTokenAtPath(internals, input.destination.setId, input.destination.path);
  if (destinationPath.kind === 'TokenNameConflict') {
    return tokenNameConflictFailure(destinationPath.conflictingIds);
  }
  if (destinationPath.kind === 'Found') {
    return tokenNameConflictFailure([destinationPath.tokenId]);
  }
  const decoded = decodePersistedTokenRecord(source, {
    setId: located.location.setId,
    tokenId: input.tokenId,
  });
  const tokenId = allocateTokenIdentities(internals, 1)[0]!;
  const prepared = preparePersistedTokenRecord(
    {
      ...decoded,
      id: tokenId,
      path: input.destination.path,
      name: input.destination.path,
    },
    input.destination.setId,
  );
  const replacement = buildTokenYMap(prepared);
  transact(internals.ydoc, internals.origin, () => destination.set(tokenId, replacement));
  return freezeResult({ ok: true, tokenId });
}

export function duplicateTokensBatch(
  internals: TokenStoreInternals,
  inputs: readonly TokenBatchDuplicateInput[],
): TokenBatchDuplicateResult {
  if (inputs.length === 0) return freezeResult({ ok: true, duplicates: [] });
  const sortedInputs = [...inputs].sort(
    (left, right) =>
      compareCodeUnits(left.tokenId, right.tokenId) ||
      compareCodeUnits(left.destination.setId, right.destination.setId) ||
      compareCodeUnits(left.destination.path, right.destination.path),
  );
  const seenSources = new Set<TokenId>();
  const plannedDestinations = new Map<string, TokenId>();
  const preparedInputs: Array<{
    readonly input: TokenBatchDuplicateInput;
    readonly sourceSetId: string;
    readonly source: Y.Map<unknown>;
    readonly destination: Y.Map<Y.Map<unknown>>;
  }> = [];
  const plan: Array<{
    readonly sourceTokenId: TokenId;
    readonly tokenId: TokenId;
    readonly location: TokenLocation;
    readonly destination: Y.Map<Y.Map<unknown>>;
    readonly replacement: Y.Map<unknown>;
  }> = [];

  for (const input of sortedInputs) {
    assertValidIdentityString(input.tokenId, 'token.id');
    assertValidIdentityString(input.destination.setId, 'sets.id');
    if (seenSources.has(input.tokenId))
      return freezeResult({ ok: false, reason: 'DuplicateToken' });
    seenSources.add(input.tokenId);
    const validPath = invalidNameFailure(validateTokenPath(input.destination.path));
    if (validPath) return validPath;
    const located = getTokenLocation(internals, input.tokenId);
    if (located.kind === 'Missing') return freezeResult({ ok: false, reason: 'Missing' });
    if (located.kind === 'TokenLocationConflict') {
      return freezeResult({ ok: false, reason: 'TokenLocationConflict' });
    }
    const source = getTokenYMap(internals, located.location.setId)?.get(input.tokenId);
    const destination = getTokenYMap(internals, input.destination.setId);
    if (!source || !destination) return freezeResult({ ok: false, reason: 'DestinationMissing' });
    const occupied = getTokenAtPath(internals, input.destination.setId, input.destination.path);
    if (occupied.kind === 'TokenNameConflict') {
      return tokenNameConflictFailure(occupied.conflictingIds);
    }
    if (occupied.kind === 'Found') return tokenNameConflictFailure([occupied.tokenId]);

    const destinationKey = framedLocation(input.destination);
    const priorTokenId = plannedDestinations.get(destinationKey);
    if (priorTokenId) {
      return tokenNameConflictFailure([priorTokenId, input.tokenId]);
    }
    plannedDestinations.set(destinationKey, input.tokenId);
    preparedInputs.push({
      input,
      sourceSetId: located.location.setId,
      source,
      destination,
    });
  }

  const allocatedIds = allocateTokenIdentities(internals, preparedInputs.length);
  for (let index = 0; index < preparedInputs.length; index += 1) {
    const preparedInput = preparedInputs[index]!;
    const { input, sourceSetId, source, destination } = preparedInput;
    const tokenId = allocatedIds[index]!;
    const decoded = decodePersistedTokenRecord(source, {
      setId: sourceSetId,
      tokenId: input.tokenId,
    });
    const prepared = preparePersistedTokenRecord(
      {
        ...decoded,
        id: tokenId,
        path: input.destination.path,
        name: input.destination.path,
      },
      input.destination.setId,
    );
    const replacement = buildTokenYMap(prepared);
    plan.push({
      sourceTokenId: input.tokenId,
      tokenId,
      location: { ...input.destination },
      destination,
      replacement,
    });
  }

  transact(internals.ydoc, internals.origin, () => {
    for (const item of plan) item.destination.set(item.tokenId, item.replacement);
  });
  return deepFreeze({
    ok: true,
    duplicates: plan.map(({ sourceTokenId, tokenId, location }) => ({
      sourceTokenId,
      tokenId,
      location,
    })),
  });
}
