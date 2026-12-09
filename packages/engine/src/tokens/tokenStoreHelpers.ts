/**
 * Pure result/failure helpers shared by the `TokenStore` CRUD ops. Each is a
 * small deterministic builder over the op result shapes — no store state, no
 * Y.Doc access. Kept in ONE place so every op file freezes and shapes its
 * failures identically.
 */

import { deepFreeze } from '@repo/shared';
import { compareCodeUnits, type InvalidTokenNameFailure } from './conflicts';
import type { TokenId, TokenLocation, TokenNameConflictFailure } from './types';

export function freezeResult<T extends object>(result: T): T {
  return deepFreeze(result);
}

export function sameLocation(
  left: TokenLocation,
  right: TokenLocation,
): boolean {
  return left.setId === right.setId && left.path === right.path;
}

export function framedLocation(location: TokenLocation): string {
  return `${location.setId.length}:${location.setId}${location.path.length}:${location.path}`;
}

export function tokenNameConflictFailure(
  conflictingIds: readonly TokenId[],
): TokenNameConflictFailure {
  return deepFreeze({
    ok: false,
    reason: 'TokenNameConflict',
    conflictingIds: Object.freeze([...conflictingIds].sort(compareCodeUnits)),
  });
}

export function invalidNameFailure(
  validation:
    | { readonly ok: true }
    | { readonly ok: false; readonly reason: string },
): InvalidTokenNameFailure | undefined {
  return validation.ok
    ? undefined
    : Object.freeze({
        ok: false,
        reason: 'InvalidName',
        validationError: validation.reason,
      });
}
