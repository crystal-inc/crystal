import { generateId } from '@repo/shared';

import type { VariableId } from './types';
import { assertValidIdentityString, assertWellFormedUtf16 } from './validation';

export const VARIABLE_ID_ALLOCATION_ATTEMPTS = 32;

export interface VariableIdentityAllocationFailure {
  readonly reason: 'Exhausted';
  readonly attempts: number;
}

export class VariableIdentityAllocationError extends Error {
  readonly code = 'VariableIdentityAllocationFailed' as const;
  readonly failure: VariableIdentityAllocationFailure;

  constructor(attempts: number) {
    const failure = Object.freeze({ reason: 'Exhausted' as const, attempts });
    super(`Variable identity allocation exhausted after ${attempts} attempts`, {
      cause: failure,
    });
    this.name = 'VariableIdentityAllocationError';
    this.failure = failure;
  }
}

/** @internal Narrow dependency-injection seam for deterministic unit tests. */
export function createVariableIdFrom(generator: () => string): VariableId {
  return generator() as VariableId;
}

export function createVariableId(): VariableId {
  return createVariableIdFrom(generateId);
}

/** Allocate collision-free IDs against live and earlier planned identities. */
export function allocateVariableIds(
  count: number,
  reservedIds: Iterable<VariableId>,
  generator: () => string = generateId,
): readonly VariableId[] {
  const reserved = new Set<VariableId>(reservedIds);
  const allocated: VariableId[] = [];
  for (let index = 0; index < count; index += 1) {
    let candidate: VariableId | undefined;
    for (let attempt = 0; attempt < VARIABLE_ID_ALLOCATION_ATTEMPTS; attempt += 1) {
      try {
        const next = parseVariableId(generator());
        assertWellFormedUtf16(next, 'variableId');
        if (!reserved.has(next)) candidate = next;
      } catch {
        // Invalid candidates consume an attempt exactly like collisions.
      }
      if (candidate) break;
    }
    if (!candidate) throw new VariableIdentityAllocationError(VARIABLE_ID_ALLOCATION_ATTEMPTS);
    reserved.add(candidate);
    allocated.push(candidate);
  }
  return Object.freeze(allocated);
}

/** Validate an untyped persistence/protocol string at the VariableId boundary. */
export function parseVariableId(value: unknown): VariableId {
  assertValidIdentityString(value, 'variableId');
  return value as VariableId;
}
