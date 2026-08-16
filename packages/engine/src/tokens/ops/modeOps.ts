/**
 * Mode / collection / active-mode ops for `TokenStore` — CRUD for modes and
 * collections plus the active-mode setters. Effective Theme statuses are
 * derived at read time so manual Set statuses remain an independent fallback.
 * Free functions over `TokenStoreInternals`; the facade keeps thin public
 * delegators. Also holds the mode/collection name-conflict finders. Moved from
 * the facade unchanged; facade state routes through `internals`.
 */

import { assertValidIdentityString, validateName, TokenDataValidationError } from '../validation';
import type { ThemeGroup, Theme } from '../types';
import type {
  NameConflictFailure,
  ThemeGroupRecordCreateResult,
  ThemeGroupRecordUpdateResult,
  ThemeRecordCreateResult,
  ThemeRecordUpdateResult,
} from '../conflicts';
import { freezeResult, invalidNameFailure } from '../tokenStoreHelpers';
import { prepareThemeGroup, prepareTheme } from '../preparedEntities';
import { buildCollectionYMap, buildModeYMap, encodeTokenSetStatuses } from '../setState';
import { deepClone } from '../../utils/clone';
import { COLLECTION_MODE_IDS, MODE_GROUP, MODE_SELECTED_SETS, SYS_NAME } from '../keys';
import { transact } from '../../crdt/transact';
import type { NameOwnershipIndex } from '../NameOwnershipIndex';
import type { TokenStoreInternals } from '../tokenStoreInternals';

export function findCollectionNameConflict(
  ownershipIndex: NameOwnershipIndex,
  name: string,
  exceptId: string,
): NameConflictFailure<'ThemeGroupNameConflict'> | undefined {
  const conflictingIds = ownershipIndex
    .getCollectionNameOwners(name)
    .filter((id) => id !== exceptId);
  return conflictingIds.length > 0
    ? freezeResult({
        ok: false as const,
        reason: 'ThemeGroupNameConflict' as const,
        conflictingIds,
      })
    : undefined;
}

export function findModeNameConflict(
  ownershipIndex: NameOwnershipIndex,
  group: string,
  name: string,
  exceptId: string,
): NameConflictFailure<'ThemeNameConflict'> | undefined {
  const conflictingIds = ownershipIndex
    .getModeNameOwners(group, name)
    .filter((id) => id !== exceptId);
  return conflictingIds.length > 0
    ? freezeResult({
        ok: false as const,
        reason: 'ThemeNameConflict' as const,
        conflictingIds,
      })
    : undefined;
}

export function addTheme(
  internals: TokenStoreInternals,
  mode: Theme,
): ThemeRecordCreateResult {
  const preparedMode = prepareTheme(mode);
  if (internals.yModes.has(preparedMode.id))
    return freezeResult({ ok: true, modeId: preparedMode.id });
  const validName = invalidNameFailure(validateName(preparedMode.name));
  if (validName) return validName;
  assertValidIdentityString(preparedMode.groupId, 'modes.groupId');
  const conflict = findModeNameConflict(
    internals.ownershipIndex,
    preparedMode.groupId,
    preparedMode.name,
    preparedMode.id,
  );
  if (conflict) return conflict;
  transact(internals.ydoc, internals.origin, () => {
    internals.yModes.set(preparedMode.id, buildModeYMap(preparedMode));
  });
  return freezeResult({ ok: true, modeId: preparedMode.id });
}

/**
 * Move a Theme's entry from one Group's ordered membership list to another,
 * inside the caller's transaction. Both sides of membership change together
 * or neither does.
 */
function moveThemeBetweenGroups(
  internals: TokenStoreInternals,
  themeId: string,
  fromGroupId: string,
  toGroupId: string,
): void {
  const from = internals.yCollections.get(fromGroupId);
  if (from) {
    const current = from.get(COLLECTION_MODE_IDS);
    if (Array.isArray(current)) {
      from.set(
        COLLECTION_MODE_IDS,
        current.filter((candidate) => candidate !== themeId),
      );
    }
  }
  const to = internals.yCollections.get(toGroupId);
  if (to) {
    const current = to.get(COLLECTION_MODE_IDS);
    const next = Array.isArray(current) ? [...current] : [];
    if (!next.includes(themeId)) next.push(themeId);
    to.set(COLLECTION_MODE_IDS, next);
  }
}

export function updateTheme(
  internals: TokenStoreInternals,
  id: string,
  partial: Partial<Omit<Theme, 'id'>>,
): ThemeRecordUpdateResult {
  assertValidIdentityString(id, 'modes.id');
  const current = internals.getModeShadow().get(id);
  if (!current) return freezeResult({ ok: false, reason: 'Missing' });
  const preparedMode = prepareTheme({ ...current, ...partial, id });
  const nextName = preparedMode.name;
  const nextGroupId = preparedMode.groupId;
  if (nextName !== current.name || nextGroupId !== current.groupId) {
    const validName = invalidNameFailure(validateName(nextName));
    if (validName) return validName;
    assertValidIdentityString(nextGroupId, 'modes.groupId');
    const conflict = findModeNameConflict(internals.ownershipIndex, nextGroupId, nextName, id);
    if (conflict) return conflict;
  }
  transact(internals.ydoc, internals.origin, () => {
    const yMap = internals.yModes.get(id);
    if (!yMap) return;
    if (partial.name !== undefined) yMap.set(SYS_NAME, partial.name);
    if (partial.groupId !== undefined && partial.groupId !== current.groupId) {
      // Membership has two sides and they must move together. Writing only
      // the Theme's `groupId` leaves the old Group still listing it, which
      // fails the integrity check that gates EVERY ThemeStore mutation —
      // including the deletes that would otherwise repair it.
      moveThemeBetweenGroups(internals, id, current.groupId, partial.groupId);
      yMap.set(MODE_GROUP, partial.groupId);
    }
    if (partial.sets !== undefined) {
      yMap.set(
        MODE_SELECTED_SETS,
        deepClone(encodeTokenSetStatuses(preparedMode.sets)),
      );
    }
  });
  return freezeResult({ ok: true, modeId: id });
}

export function removeTheme(internals: TokenStoreInternals, id: string): void {
  assertValidIdentityString(id, 'modes.id');
  transact(internals.ydoc, internals.origin, () => {
    internals.yModes.delete(id);
  });
}

export function addThemeGroup(
  internals: TokenStoreInternals,
  collection: ThemeGroup,
): ThemeGroupRecordCreateResult {
  const preparedCollection = prepareThemeGroup(collection);
  if (internals.yCollections.has(preparedCollection.id)) {
    return freezeResult({ ok: true, collectionId: preparedCollection.id });
  }
  const validName = invalidNameFailure(validateName(preparedCollection.name));
  if (validName) return validName;
  const conflict = findCollectionNameConflict(
    internals.ownershipIndex,
    preparedCollection.name,
    preparedCollection.id,
  );
  if (conflict) return conflict;
  transact(internals.ydoc, internals.origin, () => {
    internals.yCollections.set(preparedCollection.id, buildCollectionYMap(preparedCollection));
  });
  return freezeResult({ ok: true, collectionId: preparedCollection.id });
}

export function updateThemeGroup(
  internals: TokenStoreInternals,
  id: string,
  partial: Partial<Omit<ThemeGroup, 'id'>>,
): ThemeGroupRecordUpdateResult {
  assertValidIdentityString(id, 'collections.id');
  const current = internals.getCollectionShadow().get(id);
  if (!current) return freezeResult({ ok: false, reason: 'Missing' });
  const preparedCollection = prepareThemeGroup({
    ...current,
    ...partial,
    id,
  });
  if (partial.name !== undefined) {
    const validName = invalidNameFailure(validateName(partial.name));
    if (validName) return validName;
    if (partial.name !== current.name) {
      const conflict = findCollectionNameConflict(internals.ownershipIndex, partial.name, id);
      if (conflict) return conflict;
    }
  }
  transact(internals.ydoc, internals.origin, () => {
    const yMap = internals.yCollections.get(id);
    if (!yMap) return;
    if (partial.name !== undefined) yMap.set(SYS_NAME, partial.name);
    if (partial.themeIds !== undefined) {
      yMap.set(COLLECTION_MODE_IDS, [...preparedCollection.themeIds]);
    }
  });
  return freezeResult({ ok: true, collectionId: id });
}

export function removeThemeGroup(internals: TokenStoreInternals, id: string): void {
  assertValidIdentityString(id, 'collections.id');
  transact(internals.ydoc, internals.origin, () => {
    internals.yCollections.delete(id);
    internals.yActiveModes.delete(id);
  });
}

export function setActiveTheme(
  internals: TokenStoreInternals,
  collectionId: string,
  modeId: string,
): void {
  assertValidIdentityString(collectionId, 'activeModes.collection');
  assertValidIdentityString(modeId, 'activeModes.mode');
  const collection = internals.getCollectionShadow().get(collectionId);
  if (
    !collection ||
    !internals.getModeShadow().has(modeId) ||
    !collection.themeIds.includes(modeId)
  ) {
    throw new TokenDataValidationError({
      reason: 'InvalidRelation',
      field: 'activeModes',
      value: `${collectionId}/${modeId}`,
    });
  }
  transact(internals.ydoc, internals.origin, () => {
    internals.yActiveModes.set(collectionId, modeId);
  });
}

export function clearActiveTheme(
  internals: TokenStoreInternals,
  collectionId: string,
): void {
  assertValidIdentityString(collectionId, 'activeModes.collection');
  transact(internals.ydoc, internals.origin, () => {
    internals.yActiveModes.delete(collectionId);
  });
}

export function clearAllActiveThemes(internals: TokenStoreInternals): void {
  transact(internals.ydoc, internals.origin, () => {
    internals.yActiveModes.clear();
  });
}
