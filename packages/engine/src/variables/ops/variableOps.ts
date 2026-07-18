/**
 * Per-variable write ops for `VariableStore` — set (upsert), the write preflight
 * pair, single remove, and the atomic batch remove. Free functions over
 * `VariableStoreInternals`; the facade keeps thin public delegators. Moved from
 * the facade unchanged; facade state routes through `internals`.
 */

import { deepFreeze } from '@repo/shared';
import {
  assertOptionalMatchingIdentityString,
  assertValidIdentityString,
  validateVariablePath,
} from '../validation';
import type {
  VariableBatchRemoveInput,
  VariableBatchRemoveResult,
  VariableId,
  VariableNameConflictFailure,
  VariableRemoveResult,
  VariableWriteRecord,
  VariableWriteResult,
} from '../types';
import type { InvalidVariableNameFailure } from '../conflicts';
import {
  freezeResult,
  invalidNameFailure,
  sameLocation,
  variableNameConflictFailure,
} from '../variableStoreHelpers';
import { SET_VARIABLES } from '../keys';
import { buildVariableYMap, patchVariableFields } from '../setState';
import {
  preparePersistedVariableRecord,
  type PreparedPersistedVariableRecord,
} from '../persistedVariable';
import { transact } from '../../crdt/transact';
import * as Y from 'yjs';
import type { VariableStoreInternals } from '../variableStoreInternals';
import { getVariableAtPath, getVariableLocation, getVariableYMap } from '../queries';

export function setVariable(
  internals: VariableStoreInternals,
  setId: string,
  variableId: VariableId,
  variable: VariableWriteRecord,
): VariableWriteResult {
  assertValidIdentityString(setId, 'sets.id');
  assertValidIdentityString(variableId, 'variable.id');
  assertOptionalMatchingIdentityString(variable.id, variableId, 'variable.id');
  assertOptionalMatchingIdentityString(variable.setId, setId, 'variable.setId');
  const validPath = invalidNameFailure(validateVariablePath(variable.path));
  if (validPath) return validPath;
  const prepared = preparePersistedVariableRecord({ ...variable, id: variableId }, setId);
  const preflight = preflightPreparedVariableWrite(internals, setId, variableId, prepared);
  if (!preflight.ok) return preflight;
  const ySet = internals.ySets.get(setId);
  const currentVariables = ySet?.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
  const existing = currentVariables?.get(variableId);
  const replacement = existing ? undefined : buildVariableYMap(prepared);
  transact(internals.ydoc, internals.origin, () => {
    if (!ySet) return;
    let yVars = currentVariables;
    if (!yVars) {
      yVars = new Y.Map<Y.Map<unknown>>();
      ySet.set(SET_VARIABLES, yVars);
    }
    if (existing) {
      patchVariableFields(existing, prepared);
    } else {
      yVars.set(variableId, replacement!);
    }
  });
  return freezeResult({ ok: true });
}

export function preflightVariableWrite(
  internals: VariableStoreInternals,
  setId: string,
  variableId: VariableId,
  variable: VariableWriteRecord,
): VariableWriteResult {
  assertValidIdentityString(setId, 'sets.id');
  assertValidIdentityString(variableId, 'variable.id');
  assertOptionalMatchingIdentityString(variable.id, variableId, 'variable.id');
  assertOptionalMatchingIdentityString(variable.setId, setId, 'variable.setId');
  const validPath = invalidNameFailure(validateVariablePath(variable.path));
  if (validPath) return validPath;
  const prepared = preparePersistedVariableRecord({ ...variable, id: variableId }, setId);
  return preflightPreparedVariableWrite(internals, setId, variableId, prepared);
}

function preflightPreparedVariableWrite(
  internals: VariableStoreInternals,
  setId: string,
  variableId: VariableId,
  variable: PreparedPersistedVariableRecord,
):
  | { readonly ok: true }
  | VariableNameConflictFailure
  | InvalidVariableNameFailure
  | {
      readonly ok: false;
      readonly reason: 'VariableLocationConflict' | 'StaleSource' | 'DestinationMissing';
    } {
  const validPath = invalidNameFailure(validateVariablePath(variable.path));
  if (validPath) return validPath;
  const located = getVariableLocation(internals, variableId);
  if (located.kind === 'VariableLocationConflict') {
    return freezeResult({ ok: false, reason: 'VariableLocationConflict' });
  }
  if (
    located.kind === 'Found' &&
    (located.location.setId !== setId || located.location.path !== variable.path)
  ) {
    return freezeResult({ ok: false, reason: 'StaleSource' });
  }
  if (!internals.ySets.has(setId)) return freezeResult({ ok: false, reason: 'DestinationMissing' });
  const path = getVariableAtPath(internals, setId, variable.path);
  if (path.kind === 'VariableNameConflict') {
    if (located.kind !== 'Found' || !path.conflictingIds.includes(variableId)) {
      return variableNameConflictFailure(path.conflictingIds);
    }
  }
  if (path.kind === 'Found' && path.variableId !== variableId) {
    return variableNameConflictFailure([path.variableId]);
  }
  return freezeResult({ ok: true });
}

export function removeVariable(
  internals: VariableStoreInternals,
  variableId: VariableId,
): VariableRemoveResult {
  assertValidIdentityString(variableId, 'variable.id');
  const location = getVariableLocation(internals, variableId);
  if (location.kind !== 'Found') return location;
  transact(internals.ydoc, internals.origin, () => {
    const ySet = internals.ySets.get(location.location.setId);
    const yVars = ySet?.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
    yVars?.delete(variableId);
  });
  return location;
}

export function removeVariablesBatch(
  internals: VariableStoreInternals,
  inputs: readonly VariableBatchRemoveInput[],
): VariableBatchRemoveResult {
  const seen = new Set<VariableId>();
  const plan: Array<{
    readonly input: VariableBatchRemoveInput;
    readonly variables: Y.Map<Y.Map<unknown>>;
  }> = [];
  for (const input of inputs) {
    assertValidIdentityString(input.variableId, 'variable.id');
    assertValidIdentityString(input.expectedLocation.setId, 'sets.id');
    if (seen.has(input.variableId))
      return freezeResult({ ok: false, reason: 'DuplicateVariable' });
    seen.add(input.variableId);
    const located = getVariableLocation(internals, input.variableId);
    if (located.kind === 'Missing') return freezeResult({ ok: false, reason: 'Missing' });
    if (located.kind === 'VariableLocationConflict') {
      return freezeResult({ ok: false, reason: 'VariableLocationConflict' });
    }
    if (!sameLocation(located.location, input.expectedLocation)) {
      return freezeResult({ ok: false, reason: 'StaleSource' });
    }
    const variables = getVariableYMap(internals, located.location.setId);
    if (!variables?.has(input.variableId))
      return freezeResult({ ok: false, reason: 'StaleSource' });
    plan.push({
      input: deepFreeze(structuredClone(input)),
      variables,
    });
  }
  transact(internals.ydoc, internals.origin, () => {
    for (const item of plan) item.variables.delete(item.input.variableId);
  });
  return deepFreeze({
    ok: true,
    removed: plan.map(({ input }) => input),
  });
}
