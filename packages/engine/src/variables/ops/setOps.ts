/**
 * Variable-set CRUD ops for `VariableStore` — create / update / remove /
 * reorder a set, plus the manual per-set status override. Free functions over
 * `VariableStoreInternals`; the facade keeps thin public delegators. Also holds
 * the two set-scoped helpers (`lastSetIndex`, `findSetNameConflict`) shared with
 * the import path.
 */

import * as Y from 'yjs';
import {
  assertMatchingIdentityString,
  assertOptionalMatchingIdentityString,
  assertValidIdentityString,
  VariableDataValidationError,
  validateSetName,
  validateVariablePath,
} from '../validation';
import type { TokenSetStatus, Variable, VariableId, VariableSet } from '../types';
import { VariableSetPreparationError } from '../types';
import type {
  NameConflictFailure,
  VariableSetCreateResult,
  VariableSetReorderResult,
  VariableSetUpdateResult,
} from '../conflicts';
import {
  freezeResult,
  invalidNameFailure,
  variableNameConflictFailure,
} from '../variableStoreHelpers';
import { indexAfter, sortedEntriesBySysIndex } from '../../crdt/FractionalIndex';
import {
  MODE_SELECTED_SETS,
  SET_VARIABLES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_VERSION,
} from '../keys';
import {
  buildVariableYMap,
  encodeTokenSetStatuses,
  writeSetStatuses,
} from '../setState';
import {
  preparePersistedVariableRecord,
  type PreparedPersistedVariableRecord,
} from '../persistedVariable';
import { isTokenSetStatus } from '../preparedEntities';
import { transact } from '../../crdt/transact';
import type { NameOwnershipIndex } from '../NameOwnershipIndex';
import type { VariableStoreInternals } from '../variableStoreInternals';
import { getTokenSetStatus, getVariableLocation } from '../queries';

export function lastSetIndex(ySets: Y.Map<Y.Map<unknown>>): string | null {
  const entries = sortedEntriesBySysIndex(ySets);
  const last = entries[entries.length - 1];
  return last ? ((last[1].get(SYS_INDEX) as string | undefined) ?? null) : null;
}

export function findSetNameConflict(
  ownershipIndex: NameOwnershipIndex,
  name: string,
  exceptId: string,
): NameConflictFailure<'VariableSetNameConflict'> | undefined {
  const conflictingIds = ownershipIndex.getSetNameOwners(name).filter((id) => id !== exceptId);
  return conflictingIds.length > 0
    ? freezeResult({
        ok: false as const,
        reason: 'VariableSetNameConflict' as const,
        conflictingIds,
      })
    : undefined;
}

/** How a Set is created. */
export interface AddSetOptions {
  /**
   * The new Set's manual status fallback, seeded as part of creating it.
   *
   * Deliberately only available AT CREATION. `setTokenSetStatus` clears every active
   * Theme, because asserting a manual status is exactly the act of saying the
   * document no longer derives statuses from a Theme — so a general
   * "set the status without clearing" would be a way to bypass that rule on an
   * existing Set. A Set being CREATED has no status to override and is in no
   * Theme, so seeding its fallback asserts nothing and clears nothing.
   */
  readonly status?: TokenSetStatus;
}

export function addSet(
  internals: VariableStoreInternals,
  set: VariableSet,
  options: AddSetOptions = {},
): VariableSetCreateResult {
  assertValidIdentityString(set.id, 'sets.id');
  if (options.status !== undefined && !isTokenSetStatus(options.status)) {
    throw new VariableDataValidationError({
      reason: 'InvalidRelation',
      field: 'setStatuses.status',
      value: String(options.status),
    });
  }
  if (internals.ySets.has(set.id)) return freezeResult({ ok: true, setId: set.id });
  const validName = invalidNameFailure(validateSetName(set.name));
  if (validName) return validName;
  const setConflict = findSetNameConflict(internals.ownershipIndex, set.name, set.id);
  if (setConflict) return setConflict;
  const preparedVariables: Array<readonly [VariableId, PreparedPersistedVariableRecord]> = [];
  const idsByPath = new Map<string, VariableId[]>();
  for (const [variableId, variable] of Object.entries(set.variables)) {
    assertValidIdentityString(variableId, 'variable.recordId');
    assertMatchingIdentityString(variable.id, variableId, 'variable.id');
    assertOptionalMatchingIdentityString(variable.setId, set.id, 'variable.setId');
    const path = variable.path;
    if (typeof path !== 'string') {
      throw new VariableSetPreparationError({
        reason: 'VariablePathMissing',
        setId: set.id,
        variableId,
      });
    }
    const validPath = invalidNameFailure(validateVariablePath(path));
    if (validPath) return validPath;
    if (getVariableLocation(internals, variable.id).kind !== 'Missing') {
      throw new VariableSetPreparationError({
        reason: 'IdentityAlreadyLive',
        setId: set.id,
        variableId,
      });
    }
    const pathIds = idsByPath.get(path) ?? [];
    pathIds.push(variable.id);
    idsByPath.set(path, pathIds);
    const prepared = preparePersistedVariableRecord(
      variable as Variable & {
        readonly id: VariableId;
        readonly path: string;
      },
      set.id,
    );
    preparedVariables.push([prepared.id, prepared]);
  }
  for (const variableIds of idsByPath.values()) {
    if (variableIds.length > 1) {
      return variableNameConflictFailure(variableIds);
    }
  }
  const yMap = new Y.Map<unknown>();
  yMap.set(SYS_ID, set.id);
  yMap.set(SYS_NAME, set.name);
  yMap.set(SYS_VERSION, 1);
  yMap.set(SYS_INDEX, indexAfter(lastSetIndex(internals.ySets)));
  const yVars = new Y.Map<Y.Map<unknown>>();
  for (const [variableId, variable] of preparedVariables) {
    yVars.set(variableId, buildVariableYMap(variable));
  }
  yMap.set(SET_VARIABLES, yVars);
  transact(internals.ydoc, internals.origin, () => {
    internals.ySets.set(set.id, yMap);
    if (options.status !== undefined) {
      internals.ySetStatuses.set(set.id, options.status);
    }
  });
  return freezeResult({ ok: true, setId: set.id });
}

export function updateSet(
  internals: VariableStoreInternals,
  id: string,
  partial: Partial<Omit<VariableSet, 'id'>>,
): VariableSetUpdateResult {
  assertValidIdentityString(id, 'sets.id');
  const current = internals.setStates.get(id);
  if (!current) return freezeResult({ ok: false, reason: 'Missing' });
  if (partial.name !== undefined) {
    const validName = invalidNameFailure(validateSetName(partial.name));
    if (validName) return validName;
    if (partial.name !== current.name) {
      const conflict = findSetNameConflict(internals.ownershipIndex, partial.name, id);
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

export function removeSet(internals: VariableStoreInternals, id: string): void {
  assertValidIdentityString(id, 'sets.id');
  transact(internals.ydoc, internals.origin, () => {
    for (const [themeId, theme] of internals.getModeShadow()) {
      if (!theme.selectedSets.some(({ setId }) => setId === id)) continue;
      internals.yModes
        .get(themeId)
        ?.set(
          MODE_SELECTED_SETS,
          encodeTokenSetStatuses(
            theme.selectedSets.filter(({ setId }) => setId !== id),
          ),
        );
    }
    internals.ySets.delete(id);
    internals.ySetStatuses.delete(id);
  });
}

export function reorderSets(
  internals: VariableStoreInternals,
  newOrder: readonly string[],
): VariableSetReorderResult {
  for (const id of newOrder) assertValidIdentityString(id, 'sets.order');
  const seen = new Set<string>();
  const duplicateIds: string[] = [];
  for (const id of newOrder) {
    if (seen.has(id) && !duplicateIds.includes(id)) duplicateIds.push(id);
    seen.add(id);
  }
  if (duplicateIds.length > 0) {
    return freezeResult({ ok: false, reason: 'DuplicateSet', setIds: duplicateIds });
  }
  const unknownIds = newOrder.filter((id) => !internals.setStates.has(id));
  if (unknownIds.length > 0) {
    return freezeResult({ ok: false, reason: 'UnknownSet', setIds: unknownIds });
  }
  const missingIds = [...internals.setStates.keys()].filter((id) => !seen.has(id));
  if (missingIds.length > 0) {
    return freezeResult({ ok: false, reason: 'MissingSet', setIds: missingIds });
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
  internals: VariableStoreInternals,
  id: string,
  status: TokenSetStatus,
): void {
  assertValidIdentityString(id, 'setStatuses.setId');
  if (!isTokenSetStatus(status)) {
    throw new VariableDataValidationError({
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
    internals.yActiveModes.clear();
    writeSetStatuses(internals.ySetStatuses, statuses);
  });
}
