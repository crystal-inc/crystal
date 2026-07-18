/**
 * Pure result/failure helpers shared by the `VariableStore` CRUD ops. Each is a
 * small deterministic builder over the op result shapes — no store state, no
 * Y.Doc access. Kept in ONE place so every op file freezes and shapes its
 * failures identically.
 */

import { deepFreeze } from '@repo/shared';
import { compareCodeUnits, type InvalidVariableNameFailure } from './conflicts';
import type {
  VariableId,
  VariableLocation,
  VariableNameConflictFailure,
} from './types';

export function freezeResult<T extends object>(result: T): T {
  return deepFreeze(result);
}

export function sameLocation(left: VariableLocation, right: VariableLocation): boolean {
  return left.setId === right.setId && left.path === right.path;
}

export function framedLocation(location: VariableLocation): string {
  return `${location.setId.length}:${location.setId}${location.path.length}:${location.path}`;
}

export function variableNameConflictFailure(
  conflictingIds: readonly VariableId[],
): VariableNameConflictFailure {
  return deepFreeze({
    ok: false,
    reason: 'VariableNameConflict',
    conflictingIds: Object.freeze([...conflictingIds].sort(compareCodeUnits)),
  });
}

export function invalidNameFailure(
  validation: { readonly ok: true } | { readonly ok: false; readonly reason: string },
): InvalidVariableNameFailure | undefined {
  return validation.ok
    ? undefined
    : Object.freeze({
        ok: false,
        reason: 'InvalidName',
        validationError: validation.reason,
      });
}
