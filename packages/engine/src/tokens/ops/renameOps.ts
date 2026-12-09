/**
 * Path-rename ops for `TokenStore` — the minimal single rename, the atomic
 * set-local batch rename (validate-then-apply, plus its preflight), and the
 * single-rename preflight. Consumer rewriting (other tokens' refs + node
 * bindings) is a caller-coordinated concern that lives elsewhere; these ops only
 * move the `TOKEN_PATH` key. Free functions over `TokenStoreInternals`; the
 * facade keeps thin public delegators. Moved from the facade unchanged.
 */

import { assertValidIdentityString, validateTokenPath } from '../validation';
import type {
  TokenBatchRenameMove,
  TokenBatchRenameResult,
  TokenId,
  TokenRenameResult,
} from '../types';
import { compareCodeUnits } from '../conflicts';
import {
  freezeResult,
  invalidNameFailure,
  tokenNameConflictFailure,
} from '../tokenStoreHelpers';
import { TOKEN_PATH } from '../keys';
import { transact } from '../../crdt/transact';
import type * as Y from 'yjs';
import type { TokenStoreInternals } from '../tokenStoreInternals';
import { getTokenAtPath, getTokenLocation, getTokenRecord } from '../queries';

/**
 * Minimal rename — moves the Y.Map entry to a new key. Consumer rewriting
 * (other tokens' `{refs}` and node bindings) lives in pure engine
 * helpers and is invoked by higher-level store actions, not by this
 * method.
 */
export function renameToken(
  internals: TokenStoreInternals,
  tokenId: TokenId,
  expectedPath: string,
  newPath: string,
): TokenRenameResult {
  assertValidIdentityString(tokenId, 'token.id');
  const preflight = preflightTokenRename(
    internals,
    tokenId,
    expectedPath,
    newPath,
  );
  if (!preflight.ok) return preflight;
  const location = getTokenLocation(internals, tokenId);
  if (location.kind !== 'Found')
    return freezeResult({ ok: false, reason: 'StaleSource' });
  const handle = getTokenRecord(internals, tokenId, location.location.setId);
  transact(internals.ydoc, internals.origin, () => {
    handle?.record.set(TOKEN_PATH, newPath);
  });
  return freezeResult({ ok: true });
}

/**
 * Atomically rename a complete set-local move plan. Every source and final
 * destination is validated against one current snapshot before the single
 * synchronous Yjs transaction begins, including destinations vacated by
 * another move in the same plan.
 */
export function renameTokensBatch(
  internals: TokenStoreInternals,
  setId: string,
  moves: readonly TokenBatchRenameMove[],
): TokenBatchRenameResult {
  return renameTokensBatchInternal(internals, setId, moves, true);
}

export function preflightRenameTokensBatch(
  internals: TokenStoreInternals,
  setId: string,
  moves: readonly TokenBatchRenameMove[],
): TokenBatchRenameResult {
  return renameTokensBatchInternal(internals, setId, moves, false);
}

function renameTokensBatchInternal(
  internals: TokenStoreInternals,
  setId: string,
  moves: readonly TokenBatchRenameMove[],
  apply: boolean,
): TokenBatchRenameResult {
  assertValidIdentityString(setId, 'sets.id');
  for (const move of moves) assertValidIdentityString(move.tokenId, 'token.id');
  if (moves.length === 0) return freezeResult({ ok: true });
  if (!internals.ySets.has(setId))
    return freezeResult({ ok: false, reason: 'DestinationMissing' });
  const sortedMoves = [...moves].sort((a, b) =>
    compareCodeUnits(a.tokenId, b.tokenId),
  );
  const byId = new Map<TokenId, (typeof sortedMoves)[number]>();
  const byDestination = new Map<string, TokenId>();
  const records: Array<{
    readonly record: Y.Map<unknown>;
    readonly newPath: string;
  }> = [];

  for (const move of sortedMoves) {
    if (byId.has(move.tokenId))
      return freezeResult({ ok: false, reason: 'DuplicateToken' });
    const validPath = invalidNameFailure(validateTokenPath(move.newPath));
    if (validPath) return validPath;
    byId.set(move.tokenId, move);
    const priorDestination = byDestination.get(move.newPath);
    if (priorDestination && priorDestination !== move.tokenId) {
      return tokenNameConflictFailure(
        [priorDestination, move.tokenId].sort(compareCodeUnits),
      );
    }
    byDestination.set(move.newPath, move.tokenId);
  }

  for (const move of sortedMoves) {
    const location = getTokenLocation(internals, move.tokenId);
    if (location.kind === 'Missing')
      return freezeResult({ ok: false, reason: 'Missing' });
    if (location.kind === 'TokenLocationConflict') {
      return freezeResult({ ok: false, reason: 'TokenLocationConflict' });
    }
    if (
      location.location.setId !== setId ||
      location.location.path !== move.expectedPath
    ) {
      return freezeResult({ ok: false, reason: 'StaleSource' });
    }
    const destination = getTokenAtPath(internals, setId, move.newPath);
    if (destination.kind === 'TokenNameConflict') {
      const allOccupantsMoveAway = destination.conflictingIds.every(
        (occupantId) => {
          if (occupantId === move.tokenId) return true;
          const occupantMove = byId.get(occupantId);
          return (
            occupantMove?.expectedPath === move.newPath &&
            occupantMove.newPath !== occupantMove.expectedPath
          );
        },
      );
      if (!allOccupantsMoveAway) {
        return tokenNameConflictFailure(destination.conflictingIds);
      }
    }
    if (destination.kind === 'Found' && destination.tokenId !== move.tokenId) {
      const occupantMove = byId.get(destination.tokenId);
      if (
        !occupantMove ||
        occupantMove.expectedPath !== move.newPath ||
        occupantMove.newPath === occupantMove.expectedPath
      ) {
        return tokenNameConflictFailure([destination.tokenId]);
      }
    }
    const handle = getTokenRecord(internals, move.tokenId, setId);
    if (!handle) return freezeResult({ ok: false, reason: 'StaleSource' });
    records.push({ record: handle.record, newPath: move.newPath });
  }

  if (apply) {
    transact(internals.ydoc, internals.origin, () => {
      for (const { record, newPath } of records)
        record.set(TOKEN_PATH, newPath);
    });
  }
  return freezeResult({ ok: true });
}

export function preflightTokenRename(
  internals: TokenStoreInternals,
  tokenId: TokenId,
  expectedPath: string,
  newPath: string,
): TokenRenameResult {
  assertValidIdentityString(tokenId, 'token.id');
  const validPath = invalidNameFailure(validateTokenPath(newPath));
  if (validPath) return validPath;
  const location = getTokenLocation(internals, tokenId);
  if (location.kind === 'Missing')
    return freezeResult({ ok: false, reason: 'Missing' });
  if (location.kind === 'TokenLocationConflict') {
    return freezeResult({ ok: false, reason: 'TokenLocationConflict' });
  }
  if (location.location.path !== expectedPath)
    return freezeResult({ ok: false, reason: 'StaleSource' });
  if (expectedPath === newPath) return freezeResult({ ok: true });
  const destinationPath = getTokenAtPath(
    internals,
    location.location.setId,
    newPath,
  );
  if (destinationPath.kind === 'TokenNameConflict') {
    return tokenNameConflictFailure(destinationPath.conflictingIds);
  }
  if (destinationPath.kind === 'Found' && destinationPath.tokenId !== tokenId) {
    return tokenNameConflictFailure([destinationPath.tokenId]);
  }
  return freezeResult({ ok: true });
}
