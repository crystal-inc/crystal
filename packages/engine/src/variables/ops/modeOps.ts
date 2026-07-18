/**
 * Mode / collection / active-mode ops for `VariableStore` — CRUD for modes and
 * collections plus the active-mode setters (which reapply per-set statuses).
 * Free functions over `VariableStoreInternals`; the facade keeps thin public
 * delegators. Also holds the mode/collection name-conflict finders. Moved from
 * the facade unchanged; facade state routes through `internals`.
 */

import { assertValidIdentityString, validateName, VariableDataValidationError } from '../validation';
import type { SetStatus, VariableCollection, VariableMode } from '../types';
import type {
  NameConflictFailure,
  VariableCollectionCreateResult,
  VariableCollectionUpdateResult,
  VariableModeCreateResult,
  VariableModeUpdateResult,
} from '../conflicts';
import { freezeResult, invalidNameFailure } from '../variableStoreHelpers';
import { prepareVariableCollection, prepareVariableMode } from '../preparedEntities';
import { buildCollectionYMap, buildModeYMap, writeSetStatuses } from '../setState';
import { deepClone } from '../../utils/clone';
import { COLLECTION_MODE_IDS, MODE_GROUP, MODE_SELECTED_SETS, SYS_NAME } from '../keys';
import { transact } from '../../crdt/transact';
import type { NameOwnershipIndex } from '../NameOwnershipIndex';
import type { VariableStoreInternals } from '../variableStoreInternals';

/**
 * Reapply `setStatuses` from the union of active modes' `selectedSets`.
 * Any set not covered by an active mode falls back to `disabled`.
 * Disabled-in-mode entries force disabled. Call inside a transaction.
 */
export function applySetStatusesFromActiveModes(internals: VariableStoreInternals): void {
  const next = new Map<string, SetStatus>();
  for (const id of internals.setStates.keys()) next.set(id, 'disabled');
  internals.yActiveModes.forEach((modeId) => {
    const mode = internals.getModeShadow().get(modeId);
    if (!mode) return;
    for (const cfg of mode.selectedSets) next.set(cfg.setId, cfg.status);
  });
  writeSetStatuses(internals.ySetStatuses, next);
}

export function findCollectionNameConflict(
  ownershipIndex: NameOwnershipIndex,
  name: string,
  exceptId: string,
): NameConflictFailure<'VariableCollectionNameConflict'> | undefined {
  const conflictingIds = ownershipIndex
    .getCollectionNameOwners(name)
    .filter((id) => id !== exceptId);
  return conflictingIds.length > 0
    ? freezeResult({
        ok: false as const,
        reason: 'VariableCollectionNameConflict' as const,
        conflictingIds,
      })
    : undefined;
}

export function findModeNameConflict(
  ownershipIndex: NameOwnershipIndex,
  group: string,
  name: string,
  exceptId: string,
): NameConflictFailure<'VariableModeNameConflict'> | undefined {
  const conflictingIds = ownershipIndex
    .getModeNameOwners(group, name)
    .filter((id) => id !== exceptId);
  return conflictingIds.length > 0
    ? freezeResult({
        ok: false as const,
        reason: 'VariableModeNameConflict' as const,
        conflictingIds,
      })
    : undefined;
}

export function addVariableMode(
  internals: VariableStoreInternals,
  mode: VariableMode,
): VariableModeCreateResult {
  const preparedMode = prepareVariableMode(mode);
  if (internals.yModes.has(preparedMode.id))
    return freezeResult({ ok: true, modeId: preparedMode.id });
  const validName = invalidNameFailure(validateName(preparedMode.name));
  if (validName) return validName;
  const validGroup = invalidNameFailure(validateName(preparedMode.group));
  if (validGroup) return validGroup;
  const conflict = findModeNameConflict(
    internals.ownershipIndex,
    preparedMode.group,
    preparedMode.name,
    preparedMode.id,
  );
  if (conflict) return conflict;
  transact(internals.ydoc, internals.origin, () => {
    internals.yModes.set(preparedMode.id, buildModeYMap(preparedMode));
  });
  return freezeResult({ ok: true, modeId: preparedMode.id });
}

export function updateVariableMode(
  internals: VariableStoreInternals,
  id: string,
  partial: Partial<Omit<VariableMode, 'id'>>,
): VariableModeUpdateResult {
  assertValidIdentityString(id, 'modes.id');
  const current = internals.getModeShadow().get(id);
  if (!current) return freezeResult({ ok: false, reason: 'Missing' });
  const preparedMode = prepareVariableMode({ ...current, ...partial, id });
  const nextName = preparedMode.name;
  const nextGroup = preparedMode.group;
  if (nextName !== current.name || nextGroup !== current.group) {
    const validName = invalidNameFailure(validateName(nextName));
    if (validName) return validName;
    const validGroup = invalidNameFailure(validateName(nextGroup));
    if (validGroup) return validGroup;
    const conflict = findModeNameConflict(internals.ownershipIndex, nextGroup, nextName, id);
    if (conflict) return conflict;
  }
  transact(internals.ydoc, internals.origin, () => {
    const yMap = internals.yModes.get(id);
    if (!yMap) return;
    if (partial.name !== undefined) yMap.set(SYS_NAME, partial.name);
    if (partial.group !== undefined) yMap.set(MODE_GROUP, partial.group);
    if (partial.selectedSets !== undefined) {
      yMap.set(MODE_SELECTED_SETS, deepClone(preparedMode.selectedSets));
    }
  });
  return freezeResult({ ok: true, modeId: id });
}

export function removeVariableMode(internals: VariableStoreInternals, id: string): void {
  assertValidIdentityString(id, 'modes.id');
  transact(internals.ydoc, internals.origin, () => {
    internals.yModes.delete(id);
  });
}

export function addVariableCollection(
  internals: VariableStoreInternals,
  collection: VariableCollection,
): VariableCollectionCreateResult {
  const preparedCollection = prepareVariableCollection(collection);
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

export function updateVariableCollection(
  internals: VariableStoreInternals,
  id: string,
  partial: Partial<Omit<VariableCollection, 'id'>>,
): VariableCollectionUpdateResult {
  assertValidIdentityString(id, 'collections.id');
  const current = internals.getCollectionShadow().get(id);
  if (!current) return freezeResult({ ok: false, reason: 'Missing' });
  const preparedCollection = prepareVariableCollection({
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
    if (partial.modeIds !== undefined) {
      yMap.set(COLLECTION_MODE_IDS, [...preparedCollection.modeIds]);
    }
  });
  return freezeResult({ ok: true, collectionId: id });
}

export function removeVariableCollection(internals: VariableStoreInternals, id: string): void {
  assertValidIdentityString(id, 'collections.id');
  transact(internals.ydoc, internals.origin, () => {
    internals.yCollections.delete(id);
    internals.yActiveModes.delete(id);
  });
}

export function setActiveVariableMode(
  internals: VariableStoreInternals,
  collectionId: string,
  modeId: string,
): void {
  assertValidIdentityString(collectionId, 'activeModes.collection');
  assertValidIdentityString(modeId, 'activeModes.mode');
  const collection = internals.getCollectionShadow().get(collectionId);
  if (
    !collection ||
    !internals.getModeShadow().has(modeId) ||
    !collection.modeIds.includes(modeId)
  ) {
    throw new VariableDataValidationError({
      reason: 'InvalidRelation',
      field: 'activeModes',
      value: `${collectionId}/${modeId}`,
    });
  }
  transact(internals.ydoc, internals.origin, () => {
    internals.yActiveModes.set(collectionId, modeId);
    applySetStatusesFromActiveModes(internals);
  });
}

export function clearActiveVariableMode(
  internals: VariableStoreInternals,
  collectionId: string,
): void {
  assertValidIdentityString(collectionId, 'activeModes.collection');
  transact(internals.ydoc, internals.origin, () => {
    internals.yActiveModes.delete(collectionId);
    applySetStatusesFromActiveModes(internals);
  });
}

export function clearAllActiveVariableModes(internals: VariableStoreInternals): void {
  transact(internals.ydoc, internals.origin, () => {
    internals.yActiveModes.clear();
    applySetStatusesFromActiveModes(internals);
  });
}
