/**
 * Cross-set move + duplicate ops for `VariableStore` — move a variable to a new
 * set/path, duplicate one as a fresh identity, and the atomic batch duplicate.
 * Free functions over `VariableStoreInternals`; the facade keeps thin public
 * delegators. Moved from the facade unchanged; facade state routes through
 * `internals`.
 */

import { deepFreeze } from '@repo/shared';
import { assertValidIdentityString, validateVariablePath } from '../validation';
import type {
  VariableBatchDuplicateInput,
  VariableBatchDuplicateResult,
  VariableDuplicateInput,
  VariableDuplicateResult,
  VariableId,
  VariableLocation,
  VariableMoveInput,
  VariableMoveResult,
} from '../types';
import { compareCodeUnits } from '../conflicts';
import {
  framedLocation,
  freezeResult,
  invalidNameFailure,
  sameLocation,
  variableNameConflictFailure,
} from '../variableStoreHelpers';
import { buildVariableYMap } from '../setState';
import {
  decodePersistedVariableRecord,
  preparePersistedVariableRecord,
} from '../persistedVariable';
import { transact } from '../../crdt/transact';
import type * as Y from 'yjs';
import type { VariableStoreInternals } from '../variableStoreInternals';
import {
  allocateVariableIdentities,
  getVariableAtPath,
  getVariableLocation,
  getVariableYMap,
} from '../queries';

export function moveVariable(
  internals: VariableStoreInternals,
  input: VariableMoveInput,
): VariableMoveResult {
  assertValidIdentityString(input.variableId, 'variable.id');
  assertValidIdentityString(input.expectedSource.setId, 'sets.id');
  assertValidIdentityString(input.destination.setId, 'sets.id');
  const located = getVariableLocation(internals, input.variableId);
  if (located.kind === 'Missing') return freezeResult({ ok: false, reason: 'Missing' });
  if (located.kind === 'VariableLocationConflict') {
    return freezeResult({ ok: false, reason: 'VariableLocationConflict' });
  }
  const validPath = invalidNameFailure(validateVariablePath(input.destination.path));
  if (validPath) return validPath;
  if (!sameLocation(located.location, input.expectedSource)) {
    return freezeResult({ ok: false, reason: 'StaleSource' });
  }
  const sourceVariables = getVariableYMap(internals, located.location.setId);
  const destinationVariables = getVariableYMap(internals, input.destination.setId);
  if (!sourceVariables?.has(input.variableId))
    return freezeResult({ ok: false, reason: 'StaleSource' });
  if (!destinationVariables) return freezeResult({ ok: false, reason: 'DestinationMissing' });
  const destinationPath = getVariableAtPath(internals, input.destination.setId, input.destination.path);
  if (destinationPath.kind === 'VariableNameConflict') {
    return variableNameConflictFailure(destinationPath.conflictingIds);
  }
  if (destinationPath.kind === 'Found' && destinationPath.variableId !== input.variableId) {
    return variableNameConflictFailure([destinationPath.variableId]);
  }

  const sourceRecord = sourceVariables.get(input.variableId)!;
  const decoded = decodePersistedVariableRecord(sourceRecord, {
    setId: located.location.setId,
    variableId: input.variableId,
  });
  const prepared = preparePersistedVariableRecord(
    {
      ...decoded,
      id: input.variableId,
      path: input.destination.path,
      name: input.destination.path,
    },
    input.destination.setId,
  );
  const replacement = buildVariableYMap(prepared);
  transact(internals.ydoc, internals.origin, () => {
    sourceVariables.delete(input.variableId);
    destinationVariables.set(input.variableId, replacement);
  });
  return freezeResult({ ok: true, location: { ...input.destination } });
}

export function duplicateVariableAsNew(
  internals: VariableStoreInternals,
  input: VariableDuplicateInput,
): VariableDuplicateResult {
  assertValidIdentityString(input.variableId, 'variable.id');
  assertValidIdentityString(input.destination.setId, 'sets.id');
  const located = getVariableLocation(internals, input.variableId);
  if (located.kind === 'Missing') return freezeResult({ ok: false, reason: 'Missing' });
  if (located.kind === 'VariableLocationConflict') {
    return freezeResult({ ok: false, reason: 'VariableLocationConflict' });
  }
  const validPath = invalidNameFailure(validateVariablePath(input.destination.path));
  if (validPath) return validPath;
  const source = getVariableYMap(internals, located.location.setId)?.get(input.variableId);
  const destination = getVariableYMap(internals, input.destination.setId);
  if (!source || !destination) return freezeResult({ ok: false, reason: 'DestinationMissing' });
  const destinationPath = getVariableAtPath(internals, input.destination.setId, input.destination.path);
  if (destinationPath.kind === 'VariableNameConflict') {
    return variableNameConflictFailure(destinationPath.conflictingIds);
  }
  if (destinationPath.kind === 'Found') {
    return variableNameConflictFailure([destinationPath.variableId]);
  }
  const decoded = decodePersistedVariableRecord(source, {
    setId: located.location.setId,
    variableId: input.variableId,
  });
  const variableId = allocateVariableIdentities(internals, 1)[0]!;
  const prepared = preparePersistedVariableRecord(
    {
      ...decoded,
      id: variableId,
      path: input.destination.path,
      name: input.destination.path,
    },
    input.destination.setId,
  );
  const replacement = buildVariableYMap(prepared);
  transact(internals.ydoc, internals.origin, () => destination.set(variableId, replacement));
  return freezeResult({ ok: true, variableId });
}

export function duplicateVariablesBatch(
  internals: VariableStoreInternals,
  inputs: readonly VariableBatchDuplicateInput[],
): VariableBatchDuplicateResult {
  if (inputs.length === 0) return freezeResult({ ok: true, duplicates: [] });
  const sortedInputs = [...inputs].sort(
    (left, right) =>
      compareCodeUnits(left.variableId, right.variableId) ||
      compareCodeUnits(left.destination.setId, right.destination.setId) ||
      compareCodeUnits(left.destination.path, right.destination.path),
  );
  const seenSources = new Set<VariableId>();
  const plannedDestinations = new Map<string, VariableId>();
  const preparedInputs: Array<{
    readonly input: VariableBatchDuplicateInput;
    readonly sourceSetId: string;
    readonly source: Y.Map<unknown>;
    readonly destination: Y.Map<Y.Map<unknown>>;
  }> = [];
  const plan: Array<{
    readonly sourceVariableId: VariableId;
    readonly variableId: VariableId;
    readonly location: VariableLocation;
    readonly destination: Y.Map<Y.Map<unknown>>;
    readonly replacement: Y.Map<unknown>;
  }> = [];

  for (const input of sortedInputs) {
    assertValidIdentityString(input.variableId, 'variable.id');
    assertValidIdentityString(input.destination.setId, 'sets.id');
    if (seenSources.has(input.variableId))
      return freezeResult({ ok: false, reason: 'DuplicateVariable' });
    seenSources.add(input.variableId);
    const validPath = invalidNameFailure(validateVariablePath(input.destination.path));
    if (validPath) return validPath;
    const located = getVariableLocation(internals, input.variableId);
    if (located.kind === 'Missing') return freezeResult({ ok: false, reason: 'Missing' });
    if (located.kind === 'VariableLocationConflict') {
      return freezeResult({ ok: false, reason: 'VariableLocationConflict' });
    }
    const source = getVariableYMap(internals, located.location.setId)?.get(input.variableId);
    const destination = getVariableYMap(internals, input.destination.setId);
    if (!source || !destination) return freezeResult({ ok: false, reason: 'DestinationMissing' });
    const occupied = getVariableAtPath(internals, input.destination.setId, input.destination.path);
    if (occupied.kind === 'VariableNameConflict') {
      return variableNameConflictFailure(occupied.conflictingIds);
    }
    if (occupied.kind === 'Found') return variableNameConflictFailure([occupied.variableId]);

    const destinationKey = framedLocation(input.destination);
    const priorVariableId = plannedDestinations.get(destinationKey);
    if (priorVariableId) {
      return variableNameConflictFailure([priorVariableId, input.variableId]);
    }
    plannedDestinations.set(destinationKey, input.variableId);
    preparedInputs.push({
      input,
      sourceSetId: located.location.setId,
      source,
      destination,
    });
  }

  const allocatedIds = allocateVariableIdentities(internals, preparedInputs.length);
  for (let index = 0; index < preparedInputs.length; index += 1) {
    const preparedInput = preparedInputs[index]!;
    const { input, sourceSetId, source, destination } = preparedInput;
    const variableId = allocatedIds[index]!;
    const decoded = decodePersistedVariableRecord(source, {
      setId: sourceSetId,
      variableId: input.variableId,
    });
    const prepared = preparePersistedVariableRecord(
      {
        ...decoded,
        id: variableId,
        path: input.destination.path,
        name: input.destination.path,
      },
      input.destination.setId,
    );
    const replacement = buildVariableYMap(prepared);
    plan.push({
      sourceVariableId: input.variableId,
      variableId,
      location: { ...input.destination },
      destination,
      replacement,
    });
  }

  transact(internals.ydoc, internals.origin, () => {
    for (const item of plan) item.destination.set(item.variableId, item.replacement);
  });
  return deepFreeze({
    ok: true,
    duplicates: plan.map(({ sourceVariableId, variableId, location }) => ({
      sourceVariableId,
      variableId,
      location,
    })),
  });
}
