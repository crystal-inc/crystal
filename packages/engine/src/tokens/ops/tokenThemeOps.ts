/**
 * Mode / collection / active-mode ops for `TokenStore` — CRUD for modes and
 * collections plus the active-mode setters. Effective Token Theme statuses are
 * derived at read time so manual Set statuses remain an independent fallback.
 * Free functions over `TokenStoreInternals`; the facade keeps thin public
 * delegators. Also holds the mode/collection name-conflict finders. Moved from
 * the facade unchanged; facade state routes through `internals`.
 */

import {
  assertValidIdentityString,
  validateName,
  TokenDataValidationError,
} from '../validation';
import type { TokenThemeGroup, TokenTheme } from '../types';
import type {
  NameConflictFailure,
  TokenThemeGroupRecordCreateResult,
  TokenThemeGroupRecordUpdateResult,
  TokenThemeRecordCreateResult,
  TokenThemeRecordUpdateResult,
} from '../conflicts';
import { freezeResult, invalidNameFailure } from '../tokenStoreHelpers';
import { prepareTokenThemeGroup, prepareTokenTheme } from '../preparedEntities';
import {
  buildTokenThemeGroupYMap,
  buildTokenThemeYMap,
  encodeTokenSetStatuses,
} from '../setState';
import { deepClone } from '../../utils/clone';
import {
  TOKEN_THEME_GROUP_THEME_IDS,
  TOKEN_THEME_GROUP_ID,
  TOKEN_THEME_SET_STATUSES,
  SYS_NAME,
} from '../keys';
import { transact } from '../../crdt/transact';
import type { NameOwnershipIndex } from '../NameOwnershipIndex';
import type { TokenStoreInternals } from '../tokenStoreInternals';
import { UNGROUPED_TOKEN_THEME_GROUP_ID } from '../ungroupedThemes';

export function findTokenThemeGroupNameConflict(
  ownershipIndex: NameOwnershipIndex,
  name: string,
  exceptId: string,
): NameConflictFailure<'ThemeGroupNameConflict'> | undefined {
  if (exceptId === UNGROUPED_TOKEN_THEME_GROUP_ID) return undefined;
  const conflictingIds = ownershipIndex
    .getTokenThemeGroupNameOwners(name)
    .filter((id) => id !== exceptId);
  return conflictingIds.length > 0
    ? freezeResult({
        ok: false as const,
        reason: 'ThemeGroupNameConflict' as const,
        conflictingIds,
      })
    : undefined;
}

export function findTokenThemeNameConflict(
  ownershipIndex: NameOwnershipIndex,
  group: string,
  name: string,
  exceptId: string,
): NameConflictFailure<'ThemeNameConflict'> | undefined {
  const conflictingIds = ownershipIndex
    .getTokenThemeNameOwners(group, name)
    .filter((id) => id !== exceptId);
  return conflictingIds.length > 0
    ? freezeResult({
        ok: false as const,
        reason: 'ThemeNameConflict' as const,
        conflictingIds,
      })
    : undefined;
}

export function addTokenTheme(
  internals: TokenStoreInternals,
  mode: TokenTheme,
): TokenThemeRecordCreateResult {
  const preparedMode = prepareTokenTheme(mode);
  if (internals.yTokenThemes.has(preparedMode.id))
    return freezeResult({ ok: true, themeId: preparedMode.id });
  const validName = invalidNameFailure(validateName(preparedMode.name));
  if (validName) return validName;
  assertValidIdentityString(preparedMode.groupId, 'modes.groupId');
  const conflict = findTokenThemeNameConflict(
    internals.ownershipIndex,
    preparedMode.groupId,
    preparedMode.name,
    preparedMode.id,
  );
  if (conflict) return conflict;
  transact(internals.ydoc, internals.origin, () => {
    internals.yTokenThemes.set(
      preparedMode.id,
      buildTokenThemeYMap(preparedMode),
    );
  });
  return freezeResult({ ok: true, themeId: preparedMode.id });
}

/**
 * Move a Token Theme's entry from one Group's ordered membership list to another,
 * inside the caller's transaction. Both sides of membership change together
 * or neither does.
 */
function moveTokenThemeBetweenGroups(
  internals: TokenStoreInternals,
  themeId: string,
  fromGroupId: string,
  toGroupId: string,
): void {
  const from = internals.yTokenThemeGroups.get(fromGroupId);
  if (from) {
    const current = from.get(TOKEN_THEME_GROUP_THEME_IDS);
    if (Array.isArray(current)) {
      from.set(
        TOKEN_THEME_GROUP_THEME_IDS,
        current.filter((candidate) => candidate !== themeId),
      );
    }
  }
  const to = internals.yTokenThemeGroups.get(toGroupId);
  if (to) {
    const current = to.get(TOKEN_THEME_GROUP_THEME_IDS);
    const next = Array.isArray(current) ? [...current] : [];
    if (!next.includes(themeId)) next.push(themeId);
    to.set(TOKEN_THEME_GROUP_THEME_IDS, next);
  }
}

export function updateTokenTheme(
  internals: TokenStoreInternals,
  id: string,
  partial: Partial<Omit<TokenTheme, 'id'>>,
): TokenThemeRecordUpdateResult {
  assertValidIdentityString(id, 'modes.id');
  const current = internals.getTokenThemeShadow().get(id);
  if (!current) return freezeResult({ ok: false, reason: 'Missing' });
  const preparedMode = prepareTokenTheme({ ...current, ...partial, id });
  const nextName = preparedMode.name;
  const nextGroupId = preparedMode.groupId;
  if (nextName !== current.name || nextGroupId !== current.groupId) {
    const validName = invalidNameFailure(validateName(nextName));
    if (validName) return validName;
    assertValidIdentityString(nextGroupId, 'modes.groupId');
    const conflict = findTokenThemeNameConflict(
      internals.ownershipIndex,
      nextGroupId,
      nextName,
      id,
    );
    if (conflict) return conflict;
  }
  transact(internals.ydoc, internals.origin, () => {
    const yMap = internals.yTokenThemes.get(id);
    if (!yMap) return;
    if (partial.name !== undefined) yMap.set(SYS_NAME, partial.name);
    if (partial.groupId !== undefined && partial.groupId !== current.groupId) {
      // Membership has two sides and they must move together. Writing only
      // the Token Theme's `groupId` leaves the old Group still listing it, which
      // fails the integrity check that gates EVERY TokenThemeStore mutation —
      // including the deletes that would otherwise repair it.
      moveTokenThemeBetweenGroups(
        internals,
        id,
        current.groupId,
        partial.groupId,
      );
      yMap.set(TOKEN_THEME_GROUP_ID, partial.groupId);
    }
    if (partial.sets !== undefined) {
      yMap.set(
        TOKEN_THEME_SET_STATUSES,
        deepClone(encodeTokenSetStatuses(preparedMode.sets)),
      );
    }
  });
  return freezeResult({ ok: true, themeId: id });
}

export function removeTokenTheme(
  internals: TokenStoreInternals,
  id: string,
): void {
  assertValidIdentityString(id, 'modes.id');
  transact(internals.ydoc, internals.origin, () => {
    internals.yTokenThemes.delete(id);
  });
}

export function addTokenThemeGroup(
  internals: TokenStoreInternals,
  collection: TokenThemeGroup,
): TokenThemeGroupRecordCreateResult {
  const preparedCollection = prepareTokenThemeGroup(collection);
  if (internals.yTokenThemeGroups.has(preparedCollection.id)) {
    return freezeResult({ ok: true, themeGroupId: preparedCollection.id });
  }
  const validName = invalidNameFailure(validateName(preparedCollection.name));
  if (validName) return validName;
  const conflict = findTokenThemeGroupNameConflict(
    internals.ownershipIndex,
    preparedCollection.name,
    preparedCollection.id,
  );
  if (conflict) return conflict;
  transact(internals.ydoc, internals.origin, () => {
    internals.yTokenThemeGroups.set(
      preparedCollection.id,
      buildTokenThemeGroupYMap(preparedCollection),
    );
  });
  return freezeResult({ ok: true, themeGroupId: preparedCollection.id });
}

export function updateTokenThemeGroup(
  internals: TokenStoreInternals,
  id: string,
  partial: Partial<Omit<TokenThemeGroup, 'id'>>,
): TokenThemeGroupRecordUpdateResult {
  assertValidIdentityString(id, 'collections.id');
  const current = internals.getTokenThemeGroups().get(id);
  if (!current) return freezeResult({ ok: false, reason: 'Missing' });
  const preparedCollection = prepareTokenThemeGroup({
    ...current,
    ...partial,
    id,
  });
  if (partial.name !== undefined) {
    const validName = invalidNameFailure(validateName(partial.name));
    if (validName) return validName;
    if (partial.name !== current.name) {
      const conflict = findTokenThemeGroupNameConflict(
        internals.ownershipIndex,
        partial.name,
        id,
      );
      if (conflict) return conflict;
    }
  }
  transact(internals.ydoc, internals.origin, () => {
    const yMap = internals.yTokenThemeGroups.get(id);
    if (!yMap) return;
    if (partial.name !== undefined) yMap.set(SYS_NAME, partial.name);
    if (partial.themeIds !== undefined) {
      yMap.set(TOKEN_THEME_GROUP_THEME_IDS, [...preparedCollection.themeIds]);
    }
  });
  return freezeResult({ ok: true, themeGroupId: id });
}

export function removeTokenThemeGroup(
  internals: TokenStoreInternals,
  id: string,
): void {
  assertValidIdentityString(id, 'collections.id');
  transact(internals.ydoc, internals.origin, () => {
    internals.yTokenThemeGroups.delete(id);
    internals.yActiveTokenThemes.delete(id);
  });
}

export function setActiveTokenTheme(
  internals: TokenStoreInternals,
  themeGroupId: string,
  themeId: string,
): void {
  assertValidIdentityString(themeGroupId, 'activeModes.collection');
  assertValidIdentityString(themeId, 'activeModes.mode');
  const collection = internals.getTokenThemeGroups().get(themeGroupId);
  if (
    !collection ||
    !internals.getTokenThemeShadow().has(themeId) ||
    !collection.themeIds.includes(themeId)
  ) {
    throw new TokenDataValidationError({
      reason: 'InvalidRelation',
      field: 'activeModes',
      value: `${themeGroupId}/${themeId}`,
    });
  }
  transact(internals.ydoc, internals.origin, () => {
    internals.yActiveTokenThemes.set(themeGroupId, themeId);
  });
}

export function clearActiveTokenTheme(
  internals: TokenStoreInternals,
  themeGroupId: string,
): void {
  assertValidIdentityString(themeGroupId, 'activeModes.collection');
  transact(internals.ydoc, internals.origin, () => {
    internals.yActiveTokenThemes.delete(themeGroupId);
  });
}

export function clearAllActiveTokenThemes(
  internals: TokenStoreInternals,
): void {
  transact(internals.ydoc, internals.origin, () => {
    internals.yActiveTokenThemes.clear();
  });
}
