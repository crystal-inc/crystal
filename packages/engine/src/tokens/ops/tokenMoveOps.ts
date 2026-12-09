/**
 * Cross-set move + duplicate ops for `TokenStore` — move a token to a new
 * set/path, duplicate one as a fresh identity, and the atomic batch duplicate.
 *
 * A move is a property write: a flat record gets its `setId` / `path`
 * rewritten in place, so two concurrent moves of one token converge on ONE
 * Set. A legacy nested record is converted on its first move — deleted from
 * its Set's map and recreated flat — after which it moves like any other.
 * Free functions over `TokenStoreInternals`; the facade keeps thin public
 * delegators. Moved from the facade unchanged; facade state routes through
 * `internals`.
 */

import { deepFreeze } from '@repo/shared';
import { assertValidIdentityString, validateTokenPath } from '../validation';
import type {
  TokenBatchDuplicateInput,
  TokenBatchDuplicateResult,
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
} from '../tokenStoreHelpers';
import { buildFlatTokenYMap, patchFlatTokenLocation } from '../setState';
import {
  decodePersistedTokenRecord,
  preparePersistedTokenRecord,
} from '../persistedToken';
import { transact } from '../../crdt/transact';
import type * as Y from 'yjs';
import type { TokenStoreInternals } from '../tokenStoreInternals';
import {
  allocateTokenIdentities,
  getTokenAtPath,
  decodeTokenRecord,
  getTokenLocation,
  getTokenRecord,
  type TokenRecordHandle,
} from '../queries';

export function moveToken(
  internals: TokenStoreInternals,
  input: TokenMoveInput,
): TokenMoveResult {
  assertValidIdentityString(input.tokenId, 'token.id');
  assertValidIdentityString(input.expectedSource.setId, 'sets.id');
  assertValidIdentityString(input.destination.setId, 'sets.id');
  const located = getTokenLocation(internals, input.tokenId);
  if (located.kind === 'Missing')
    return freezeResult({ ok: false, reason: 'Missing' });
  if (located.kind === 'TokenLocationConflict') {
    return freezeResult({ ok: false, reason: 'TokenLocationConflict' });
  }
  const validPath = invalidNameFailure(
    validateTokenPath(input.destination.path),
  );
  if (validPath) return validPath;
  if (!sameLocation(located.location, input.expectedSource)) {
    return freezeResult({ ok: false, reason: 'StaleSource' });
  }
  const source = getTokenRecord(
    internals,
    input.tokenId,
    located.location.setId,
  );
  if (!source) return freezeResult({ ok: false, reason: 'StaleSource' });
  if (!internals.ySets.has(input.destination.setId)) {
    return freezeResult({ ok: false, reason: 'DestinationMissing' });
  }
  const destinationPath = getTokenAtPath(
    internals,
    input.destination.setId,
    input.destination.path,
  );
  if (destinationPath.kind === 'TokenNameConflict') {
    return tokenNameConflictFailure(destinationPath.conflictingIds);
  }
  if (
    destinationPath.kind === 'Found' &&
    destinationPath.tokenId !== input.tokenId
  ) {
    return tokenNameConflictFailure([destinationPath.tokenId]);
  }

  if (source.layout === 'flat') {
    transact(internals.ydoc, internals.origin, () => {
      patchFlatTokenLocation(
        source.record,
        input.destination.setId,
        input.destination.path,
      );
    });
    return freezeResult({ ok: true, location: { ...input.destination } });
  }
  const decoded = decodePersistedTokenRecord(source.record, {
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
  const replacement = buildFlatTokenYMap(prepared);
  transact(internals.ydoc, internals.origin, () => {
    source.container.delete(input.tokenId);
    internals.yTokens.set(input.tokenId, replacement);
  });
  return freezeResult({ ok: true, location: { ...input.destination } });
}

export function duplicateTokenAsNew(
  internals: TokenStoreInternals,
  input: TokenBatchDuplicateInput,
): TokenDuplicateResult {
  assertValidIdentityString(input.tokenId, 'token.id');
  assertValidIdentityString(input.destination.setId, 'sets.id');
  const located = getTokenLocation(internals, input.tokenId);
  if (located.kind === 'Missing')
    return freezeResult({ ok: false, reason: 'Missing' });
  if (located.kind === 'TokenLocationConflict') {
    return freezeResult({ ok: false, reason: 'TokenLocationConflict' });
  }
  const validPath = invalidNameFailure(
    validateTokenPath(input.destination.path),
  );
  if (validPath) return validPath;
  const source = getTokenRecord(
    internals,
    input.tokenId,
    located.location.setId,
  );
  if (!source || !internals.ySets.has(input.destination.setId)) {
    return freezeResult({ ok: false, reason: 'DestinationMissing' });
  }
  const destinationPath = getTokenAtPath(
    internals,
    input.destination.setId,
    input.destination.path,
  );
  if (destinationPath.kind === 'TokenNameConflict') {
    return tokenNameConflictFailure(destinationPath.conflictingIds);
  }
  if (destinationPath.kind === 'Found') {
    return tokenNameConflictFailure([destinationPath.tokenId]);
  }
  const decoded = decodeTokenRecord(
    source,
    located.location.setId,
    input.tokenId,
  );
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
  const replacement = buildFlatTokenYMap(prepared);
  transact(internals.ydoc, internals.origin, () =>
    internals.yTokens.set(tokenId, replacement),
  );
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
    readonly source: TokenRecordHandle;
  }> = [];
  const plan: Array<{
    readonly sourceTokenId: TokenId;
    readonly tokenId: TokenId;
    readonly location: TokenLocation;
    readonly replacement: Y.Map<unknown>;
  }> = [];

  for (const input of sortedInputs) {
    assertValidIdentityString(input.tokenId, 'token.id');
    assertValidIdentityString(input.destination.setId, 'sets.id');
    if (seenSources.has(input.tokenId))
      return freezeResult({ ok: false, reason: 'DuplicateToken' });
    seenSources.add(input.tokenId);
    const validPath = invalidNameFailure(
      validateTokenPath(input.destination.path),
    );
    if (validPath) return validPath;
    const located = getTokenLocation(internals, input.tokenId);
    if (located.kind === 'Missing')
      return freezeResult({ ok: false, reason: 'Missing' });
    if (located.kind === 'TokenLocationConflict') {
      return freezeResult({ ok: false, reason: 'TokenLocationConflict' });
    }
    const source = getTokenRecord(
      internals,
      input.tokenId,
      located.location.setId,
    );
    if (!source || !internals.ySets.has(input.destination.setId)) {
      return freezeResult({ ok: false, reason: 'DestinationMissing' });
    }
    const occupied = getTokenAtPath(
      internals,
      input.destination.setId,
      input.destination.path,
    );
    if (occupied.kind === 'TokenNameConflict') {
      return tokenNameConflictFailure(occupied.conflictingIds);
    }
    if (occupied.kind === 'Found')
      return tokenNameConflictFailure([occupied.tokenId]);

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
    });
  }

  const allocatedIds = allocateTokenIdentities(
    internals,
    preparedInputs.length,
  );
  for (let index = 0; index < preparedInputs.length; index += 1) {
    const preparedInput = preparedInputs[index]!;
    const { input, sourceSetId, source } = preparedInput;
    const tokenId = allocatedIds[index]!;
    const decoded = decodeTokenRecord(source, sourceSetId, input.tokenId);
    const prepared = preparePersistedTokenRecord(
      {
        ...decoded,
        id: tokenId,
        path: input.destination.path,
        name: input.destination.path,
      },
      input.destination.setId,
    );
    const replacement = buildFlatTokenYMap(prepared);
    plan.push({
      sourceTokenId: input.tokenId,
      tokenId,
      location: { ...input.destination },
      replacement,
    });
  }

  transact(internals.ydoc, internals.origin, () => {
    for (const item of plan)
      internals.yTokens.set(item.tokenId, item.replacement);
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
