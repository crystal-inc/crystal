/**
 * Path-rename ops for `VariableStore` — the minimal single rename, the atomic
 * set-local batch rename (validate-then-apply, plus its preflight), and the
 * single-rename preflight. Consumer rewriting (other variables' refs + node
 * bindings) is a caller-coordinated concern that lives elsewhere; these ops only
 * move the `VAR_PATH` key. Free functions over `VariableStoreInternals`; the
 * facade keeps thin public delegators. Moved from the facade unchanged.
 */

import { assertValidIdentityString, validateVariablePath } from '../validation';
import type {
  VariableBatchRenameMove,
  VariableBatchRenameResult,
  VariableId,
  VariableRenameResult,
} from '../types';
import { compareCodeUnits } from '../conflicts';
import {
  freezeResult,
  invalidNameFailure,
  variableNameConflictFailure,
} from '../variableStoreHelpers';
import { SET_VARIABLES, VAR_PATH } from '../keys';
import { transact } from '../../crdt/transact';
import type * as Y from 'yjs';
import type { VariableStoreInternals } from '../variableStoreInternals';
import { getVariableAtPath, getVariableLocation, getVariableYMap } from '../queries';

/**
 * Minimal rename — moves the Y.Map entry to a new key. Consumer rewriting
 * (other variables' `{refs}` and node bindings) lives in pure engine
 * helpers and is invoked by higher-level store actions, not by this
 * method.
 */
export function renameVariable(
  internals: VariableStoreInternals,
  variableId: VariableId,
  expectedPath: string,
  newPath: string,
): VariableRenameResult {
  assertValidIdentityString(variableId, 'variable.id');
  const preflight = preflightVariableRename(internals, variableId, expectedPath, newPath);
  if (!preflight.ok) return preflight;
  const location = getVariableLocation(internals, variableId);
  if (location.kind !== 'Found') return freezeResult({ ok: false, reason: 'StaleSource' });
  transact(internals.ydoc, internals.origin, () => {
    const ySet = internals.ySets.get(location.location.setId);
    const yVars = ySet?.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
    if (!yVars) return;
    yVars.get(variableId)?.set(VAR_PATH, newPath);
  });
  return freezeResult({ ok: true });
}

/**
 * Atomically rename a complete set-local move plan. Every source and final
 * destination is validated against one current snapshot before the single
 * synchronous Yjs transaction begins, including destinations vacated by
 * another move in the same plan.
 */
export function renameVariablesBatch(
  internals: VariableStoreInternals,
  setId: string,
  moves: readonly VariableBatchRenameMove[],
): VariableBatchRenameResult {
  return renameVariablesBatchInternal(internals, setId, moves, true);
}

export function preflightRenameVariablesBatch(
  internals: VariableStoreInternals,
  setId: string,
  moves: readonly VariableBatchRenameMove[],
): VariableBatchRenameResult {
  return renameVariablesBatchInternal(internals, setId, moves, false);
}

function renameVariablesBatchInternal(
  internals: VariableStoreInternals,
  setId: string,
  moves: readonly VariableBatchRenameMove[],
  apply: boolean,
): VariableBatchRenameResult {
  assertValidIdentityString(setId, 'sets.id');
  for (const move of moves) assertValidIdentityString(move.variableId, 'variable.id');
  if (moves.length === 0) return freezeResult({ ok: true });
  const yVariables = getVariableYMap(internals, setId);
  if (!yVariables) return freezeResult({ ok: false, reason: 'DestinationMissing' });
  const sortedMoves = [...moves].sort((a, b) => compareCodeUnits(a.variableId, b.variableId));
  const byId = new Map<VariableId, (typeof sortedMoves)[number]>();
  const byDestination = new Map<string, VariableId>();
  const records: Array<{
    readonly record: Y.Map<unknown>;
    readonly newPath: string;
  }> = [];

  for (const move of sortedMoves) {
    if (byId.has(move.variableId))
      return freezeResult({ ok: false, reason: 'DuplicateVariable' });
    const validPath = invalidNameFailure(validateVariablePath(move.newPath));
    if (validPath) return validPath;
    byId.set(move.variableId, move);
    const priorDestination = byDestination.get(move.newPath);
    if (priorDestination && priorDestination !== move.variableId) {
      return variableNameConflictFailure(
        [priorDestination, move.variableId].sort(compareCodeUnits),
      );
    }
    byDestination.set(move.newPath, move.variableId);
  }

  for (const move of sortedMoves) {
    const location = getVariableLocation(internals, move.variableId);
    if (location.kind === 'Missing') return freezeResult({ ok: false, reason: 'Missing' });
    if (location.kind === 'VariableLocationConflict') {
      return freezeResult({ ok: false, reason: 'VariableLocationConflict' });
    }
    if (location.location.setId !== setId || location.location.path !== move.expectedPath) {
      return freezeResult({ ok: false, reason: 'StaleSource' });
    }
    const destination = getVariableAtPath(internals, setId, move.newPath);
    if (destination.kind === 'VariableNameConflict') {
      const allOccupantsMoveAway = destination.conflictingIds.every((occupantId) => {
        if (occupantId === move.variableId) return true;
        const occupantMove = byId.get(occupantId);
        return (
          occupantMove?.expectedPath === move.newPath &&
          occupantMove.newPath !== occupantMove.expectedPath
        );
      });
      if (!allOccupantsMoveAway) {
        return variableNameConflictFailure(destination.conflictingIds);
      }
    }
    if (destination.kind === 'Found' && destination.variableId !== move.variableId) {
      const occupantMove = byId.get(destination.variableId);
      if (
        !occupantMove ||
        occupantMove.expectedPath !== move.newPath ||
        occupantMove.newPath === occupantMove.expectedPath
      ) {
        return variableNameConflictFailure([destination.variableId]);
      }
    }
    const record = yVariables.get(move.variableId);
    if (!record) return freezeResult({ ok: false, reason: 'StaleSource' });
    records.push({ record, newPath: move.newPath });
  }

  if (apply) {
    transact(internals.ydoc, internals.origin, () => {
      for (const { record, newPath } of records) record.set(VAR_PATH, newPath);
    });
  }
  return freezeResult({ ok: true });
}

export function preflightVariableRename(
  internals: VariableStoreInternals,
  variableId: VariableId,
  expectedPath: string,
  newPath: string,
): VariableRenameResult {
  assertValidIdentityString(variableId, 'variable.id');
  const validPath = invalidNameFailure(validateVariablePath(newPath));
  if (validPath) return validPath;
  const location = getVariableLocation(internals, variableId);
  if (location.kind === 'Missing') return freezeResult({ ok: false, reason: 'Missing' });
  if (location.kind === 'VariableLocationConflict') {
    return freezeResult({ ok: false, reason: 'VariableLocationConflict' });
  }
  if (location.location.path !== expectedPath)
    return freezeResult({ ok: false, reason: 'StaleSource' });
  if (expectedPath === newPath) return freezeResult({ ok: true });
  const destinationPath = getVariableAtPath(internals, location.location.setId, newPath);
  if (destinationPath.kind === 'VariableNameConflict') {
    return variableNameConflictFailure(destinationPath.conflictingIds);
  }
  if (destinationPath.kind === 'Found' && destinationPath.variableId !== variableId) {
    return variableNameConflictFailure([destinationPath.variableId]);
  }
  return freezeResult({ ok: true });
}
