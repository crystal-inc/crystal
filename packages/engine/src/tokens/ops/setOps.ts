/**
 * Token-set CRUD ops for `TokenStore` — create / update / remove /
 * reorder a set, plus the manual per-set status override. Free functions over
 * `TokenStoreInternals`; the facade keeps thin public delegators. Also holds
 * `lastSetIndex`, which the import apply lane in `storeOps` shares, and
 * `findSetNameConflict`, which stays local to this file.
 */

import * as Y from 'yjs';
import {
  assertMatchingIdentityString,
  assertOptionalMatchingIdentityString,
  assertValidIdentityString,
  TokenDataValidationError,
  validateSetName,
  validateTokenPath,
} from '../validation';
import {
  TokenSetPreparationError,
  type TokenSetStatus,
  type Token,
  type TokenId,
  type TokenSet,
} from '../types';
import type {
  NameConflictFailure,
  TokenSetCreateResult,
  TokenSetReorderResult,
  TokenSetUpdateResult,
} from '../conflicts';
import {
  freezeResult,
  invalidNameFailure,
  tokenNameConflictFailure,
} from '../tokenStoreHelpers';
import {
  indexAfter,
  sortedEntriesBySysIndex,
} from '../../crdt/FractionalIndex';
import {
  TOKEN_THEME_SET_STATUSES,
  SET_TOKENS,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_VERSION,
} from '../keys';
import {
  buildFlatTokenYMap,
  encodeTokenSetStatuses,
  writeSetStatuses,
} from '../setState';
import {
  preparePersistedTokenRecord,
  type PreparedPersistedTokenRecord,
} from '../persistedToken';
import { isTokenSetStatus } from '../preparedEntities';
import { transact } from '../../crdt/transact';
import type { NameOwnershipIndex } from '../NameOwnershipIndex';
import type { TokenStoreInternals } from '../tokenStoreInternals';
import {
  deleteFlatMembersOf,
  getTokenSetStatus,
  getTokenLocation,
} from '../queries';

export function lastSetIndex(ySets: Y.Map<Y.Map<unknown>>): string | null {
  const entries = sortedEntriesBySysIndex(ySets);
  const last = entries[entries.length - 1];
  return last ? ((last[1].get(SYS_INDEX) as string | undefined) ?? null) : null;
}

export function findSetNameConflict(
  ownershipIndex: NameOwnershipIndex,
  name: string,
  exceptId: string,
): NameConflictFailure<'TokenSetNameConflict'> | undefined {
  const conflictingIds = ownershipIndex
    .getSetNameOwners(name)
    .filter((id) => id !== exceptId);
  return conflictingIds.length > 0
    ? freezeResult({
        ok: false as const,
        reason: 'TokenSetNameConflict' as const,
        conflictingIds,
      })
    : undefined;
}

/** How a Set is created. */
export interface AddSetOptions {
  /**
   * The new Set's manual status fallback, seeded as part of creating it.
   *
   * Deliberately only available AT CREATION. `setTokenSetStatus` clears every
   * active Token Theme, because asserting a manual status is exactly the act of
   * saying the document no longer derives statuses from a Token Theme — so a
   * general "set the status without clearing" would be a way to bypass that
   * rule on an existing Set. A Set being CREATED has no status to override and
   * is in no Token Theme, so seeding its fallback asserts nothing and clears
   * nothing.
   */
  readonly status?: TokenSetStatus;
}

export function addSet(
  internals: TokenStoreInternals,
  set: TokenSet,
  options: AddSetOptions = {},
): TokenSetCreateResult {
  assertValidIdentityString(set.id, 'sets.id');
  if (options.status !== undefined && !isTokenSetStatus(options.status)) {
    throw new TokenDataValidationError({
      reason: 'InvalidRelation',
      field: 'setStatuses.status',
      value: String(options.status),
    });
  }
  if (internals.ySets.has(set.id))
    return freezeResult({ ok: true, setId: set.id });
  const validName = invalidNameFailure(validateSetName(set.name));
  if (validName) return validName;
  const setConflict = findSetNameConflict(
    internals.ownershipIndex,
    set.name,
    set.id,
  );
  if (setConflict) return setConflict;
  const preparedTokens: Array<
    readonly [TokenId, PreparedPersistedTokenRecord]
  > = [];
  const idsByPath = new Map<string, TokenId[]>();
  for (const [tokenId, token] of Object.entries(set.tokens)) {
    assertValidIdentityString(tokenId, 'token.recordId');
    assertMatchingIdentityString(token.id, tokenId, 'token.id');
    assertOptionalMatchingIdentityString(token.setId, set.id, 'token.setId');
    const path = token.path;
    if (typeof path !== 'string') {
      throw new TokenSetPreparationError({
        reason: 'TokenPathMissing',
        setId: set.id,
        tokenId,
      });
    }
    const validPath = invalidNameFailure(validateTokenPath(path));
    if (validPath) return validPath;
    if (getTokenLocation(internals, token.id).kind !== 'Missing') {
      throw new TokenSetPreparationError({
        reason: 'IdentityAlreadyLive',
        setId: set.id,
        tokenId,
      });
    }
    const pathIds = idsByPath.get(path) ?? [];
    pathIds.push(token.id);
    idsByPath.set(path, pathIds);
    const prepared = preparePersistedTokenRecord(
      token as Token & {
        readonly id: TokenId;
        readonly path: string;
      },
      set.id,
    );
    preparedTokens.push([prepared.id, prepared]);
  }
  for (const tokenIds of idsByPath.values()) {
    if (tokenIds.length > 1) {
      return tokenNameConflictFailure(tokenIds);
    }
  }
  const yMap = new Y.Map<unknown>();
  yMap.set(SYS_ID, set.id);
  yMap.set(SYS_NAME, set.name);
  yMap.set(SYS_VERSION, 1);
  yMap.set(SYS_INDEX, indexAfter(lastSetIndex(internals.ySets)));
  // The Set record keeps its (now always empty) nested `tokens` map so its
  // shape stays exactly what every reader of the record requires; the tokens
  // themselves are flat records naming the Set.
  yMap.set(SET_TOKENS, new Y.Map<Y.Map<unknown>>());
  const yTokens = preparedTokens.map(
    ([tokenId, token]) => [tokenId, buildFlatTokenYMap(token)] as const,
  );
  transact(internals.ydoc, internals.origin, () => {
    deleteFlatMembersOf(internals, set.id);
    internals.ySets.set(set.id, yMap);
    for (const [tokenId, yToken] of yTokens)
      internals.yTokens.set(tokenId, yToken);
    if (options.status !== undefined) {
      internals.ySetStatuses.set(set.id, options.status);
    }
  });
  return freezeResult({ ok: true, setId: set.id });
}

export function updateSet(
  internals: TokenStoreInternals,
  id: string,
  partial: Partial<Omit<TokenSet, 'id'>>,
): TokenSetUpdateResult {
  assertValidIdentityString(id, 'sets.id');
  const current = internals.setStates.get(id);
  if (!current) return freezeResult({ ok: false, reason: 'Missing' });
  if (partial.name !== undefined) {
    const validName = invalidNameFailure(validateSetName(partial.name));
    if (validName) return validName;
    if (partial.name !== current.name) {
      const conflict = findSetNameConflict(
        internals.ownershipIndex,
        partial.name,
        id,
      );
      if (conflict) return conflict;
    }
  }
  transact(internals.ydoc, internals.origin, () => {
    const yMap = internals.ySets.get(id);
    if (!yMap) return;
    if (partial.name !== undefined) yMap.set(SYS_NAME, partial.name);
  });
  return freezeResult({ ok: true, setId: id });
}

export function removeSet(internals: TokenStoreInternals, id: string): void {
  assertValidIdentityString(id, 'sets.id');
  transact(internals.ydoc, internals.origin, () => {
    for (const [themeId, tokenTheme] of internals.getTokenThemeShadow()) {
      if (!tokenTheme.sets.some(({ setId }) => setId === id)) continue;
      internals.yTokenThemes
        .get(themeId)
        ?.set(
          TOKEN_THEME_SET_STATUSES,
          encodeTokenSetStatuses(
            tokenTheme.sets.filter(({ setId }) => setId !== id),
          ),
        );
    }
    internals.ySets.delete(id);
    deleteFlatMembersOf(internals, id);
    internals.ySetStatuses.delete(id);
  });
}

export function reorderSets(
  internals: TokenStoreInternals,
  newOrder: readonly string[],
): TokenSetReorderResult {
  for (const id of newOrder) assertValidIdentityString(id, 'sets.order');
  const seen = new Set<string>();
  const duplicateIds: string[] = [];
  for (const id of newOrder) {
    if (seen.has(id) && !duplicateIds.includes(id)) duplicateIds.push(id);
    seen.add(id);
  }
  if (duplicateIds.length > 0) {
    return freezeResult({
      ok: false,
      reason: 'DuplicateSet',
      setIds: duplicateIds,
    });
  }
  const unknownIds = newOrder.filter((id) => !internals.setStates.has(id));
  if (unknownIds.length > 0) {
    return freezeResult({
      ok: false,
      reason: 'UnknownSet',
      setIds: unknownIds,
    });
  }
  const missingIds = [...internals.setStates.keys()].filter(
    (id) => !seen.has(id),
  );
  if (missingIds.length > 0) {
    return freezeResult({
      ok: false,
      reason: 'MissingSet',
      setIds: missingIds,
    });
  }
  transact(internals.ydoc, internals.origin, () => {
    let prev: string | null = null;
    for (const id of newOrder) {
      const yMap = internals.ySets.get(id);
      if (!yMap) continue;
      const next = indexAfter(prev);
      yMap.set(SYS_INDEX, next);
      prev = next;
    }
  });
  return freezeResult({ ok: true });
}

export function setTokenSetStatus(
  internals: TokenStoreInternals,
  id: string,
  status: TokenSetStatus,
): void {
  assertValidIdentityString(id, 'setStatuses.setId');
  if (!isTokenSetStatus(status)) {
    throw new TokenDataValidationError({
      reason: 'InvalidRelation',
      field: 'setStatuses.status',
      value: String(status),
    });
  }
  if (!internals.ySets.has(id)) return;
  // Manual override: capture the current per-set statuses, clear active
  // mode selections (since we no longer derive statuses from a mode), and
  // write statuses back with the override applied.
  transact(internals.ydoc, internals.origin, () => {
    const statuses = new Map<string, TokenSetStatus>();
    for (const sid of internals.setStates.keys()) {
      statuses.set(sid, getTokenSetStatus(internals, sid));
    }
    statuses.set(id, status);
    internals.yActiveTokenThemes.clear();
    writeSetStatuses(internals.ySetStatuses, statuses);
  });
}
