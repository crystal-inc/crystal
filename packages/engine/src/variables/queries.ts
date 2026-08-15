/**
 * Read-projection + pure-derive helpers for `VariableStore`. Free functions over
 * `VariableStoreInternals` that answer variable-location / path / conflict
 * queries off the ownership index + set-state shadow, read a set's status, and
 * allocate/choose variable identities. No Y.Doc mutation. Consumed by the facade
 * (thin public delegators) AND by the CRUD ops. Moved from the facade unchanged.
 */

import { compareCodeUnits, type VariableNameConflictState } from './conflicts';
import type {
  MaterializedVariable,
  SetStatus,
  VariableId,
  VariableIdentityPolicy,
  VariableLocation,
  VariableLocationResult,
  VariablePathResult,
} from './types';
import { VariableDataValidationError } from './validation';
import { allocateVariableIds } from './identity';
import { SET_VARIABLES } from './keys';
import { decodePersistedSetStatus } from './setState';
import type * as Y from 'yjs';
import type { VariableStoreInternals } from './variableStoreInternals';
import { deriveActiveThemeSetStatuses } from './themeStatus';

export function getVariableLocation(
  internals: VariableStoreInternals,
  variableId: VariableId,
): VariableLocationResult {
  const locations = internals.ownershipIndex.getLocations(variableId);
  if (locations.length === 0) return Object.freeze({ kind: 'Missing', variableId });
  if (locations.length === 1) {
    return Object.freeze({
      kind: 'Found',
      variableId,
      location: locations[0]!,
    });
  }
  return Object.freeze({
    kind: 'VariableLocationConflict',
    variableId,
    locations,
  });
}

export function getVariableLocationConflicts(
  internals: VariableStoreInternals,
): readonly Extract<VariableLocationResult, { readonly kind: 'VariableLocationConflict' }>[] {
  const conflicts: Extract<
    VariableLocationResult,
    { readonly kind: 'VariableLocationConflict' }
  >[] = [];
  for (const variableId of [...internals.ownershipIndex.variableIds()].sort(compareCodeUnits)) {
    const result = getVariableLocation(internals, variableId);
    if (result.kind === 'VariableLocationConflict') conflicts.push(result);
  }
  return Object.freeze(conflicts);
}

export function getVariableAtPath(
  internals: VariableStoreInternals,
  setId: string,
  path: string,
): VariablePathResult {
  const variableIds = internals.ownershipIndex.getPathOwners(setId, path);
  if (variableIds.length === 0) return Object.freeze({ kind: 'Missing', setId, path });
  if (variableIds.length === 1) {
    const variableId = variableIds[0];
    if (variableId) return Object.freeze({ kind: 'Found', setId, path, variableId });
  }
  return Object.freeze({
    kind: 'VariableNameConflict',
    setId,
    path,
    conflictingIds: variableIds,
  });
}

export function getVariableNameConflicts(
  internals: VariableStoreInternals,
): readonly Extract<VariablePathResult, { readonly kind: 'VariableNameConflict' }>[] {
  const conflicts: Extract<VariablePathResult, { readonly kind: 'VariableNameConflict' }>[] = [];
  for (const setId of [...internals.ownershipIndex.getPathIndex().keys()].sort(compareCodeUnits)) {
    const paths = internals.ownershipIndex.getPathIndex().get(setId);
    if (!paths) continue;
    for (const path of [...paths.keys()].sort(compareCodeUnits)) {
      const result = getVariableAtPath(internals, setId, path);
      if (result.kind === 'VariableNameConflict') conflicts.push(result);
    }
  }
  return Object.freeze(conflicts);
}

export function getNameConflicts(
  internals: VariableStoreInternals,
): readonly VariableNameConflictState[] {
  return internals.ownershipIndex.getConflicts();
}

export function getVariableLocationIndex(
  internals: VariableStoreInternals,
): ReadonlyMap<VariableId, readonly VariableLocation[]> {
  return internals.ownershipIndex.getLocationIndex();
}

export function getVariablePathIndex(
  internals: VariableStoreInternals,
): ReadonlyMap<string, ReadonlyMap<string, readonly VariableId[]>> {
  return internals.ownershipIndex.getPathIndex();
}

export function getVariable(
  internals: VariableStoreInternals,
  variableId: VariableId,
): MaterializedVariable | undefined {
  const location = getVariableLocation(internals, variableId);
  if (location.kind !== 'Found') return undefined;
  return internals.setStates.get(location.location.setId)?.variables.get(variableId);
}

export function getVariableYMap(
  internals: VariableStoreInternals,
  setId: string,
): Y.Map<Y.Map<unknown>> | undefined {
  return internals.ySets.get(setId)?.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
}

export function getSetStatus(internals: VariableStoreInternals, id: string): SetStatus {
  const themed = deriveActiveThemeSetStatuses(
    internals.setStates.keys(),
    internals.getActiveModesShadow().entries(),
    (themeId) => internals.getModeShadow().get(themeId),
    (groupId) => internals.getCollectionShadow().get(groupId),
  );
  if (themed) return themed.get(id) ?? 'disabled';
  return getManualSetStatus(internals, id);
}

export function getManualSetStatus(internals: VariableStoreInternals, id: string): SetStatus {
  const rawStatus = internals.ySetStatuses.get(id);
  if (rawStatus === undefined) return 'enabled';
  const status = decodePersistedSetStatus(rawStatus);
  if (status === undefined) {
    throw new VariableDataValidationError({
      reason: 'InvalidRelation',
      field: 'setStatuses.status',
      value: String(rawStatus),
    });
  }
  return status;
}

export function allocateVariableIdentities(
  internals: VariableStoreInternals,
  count: number,
): readonly VariableId[] {
  return allocateVariableIds(
    count,
    internals.ownershipIndex.variableIds(),
    internals.variableIdGenerator,
  );
}

export function chooseVariableIdentity(
  internals: VariableStoreInternals,
  variableId: VariableId,
  policy: VariableIdentityPolicy,
): VariableId {
  return policy === 'preserve' ? variableId : allocateVariableIdentities(internals, 1)[0]!;
}
