import { generateId } from '@repo/shared';

import type { TokenId } from './types';
import { assertValidIdentityString, assertWellFormedUtf16 } from './validation';

export const TOKEN_ID_ALLOCATION_ATTEMPTS = 32;

export interface TokenIdentityAllocationFailure {
  readonly reason: 'Exhausted';
  readonly attempts: number;
}

export class TokenIdentityAllocationError extends Error {
  readonly code = 'TokenIdentityAllocationFailed' as const;
  readonly failure: TokenIdentityAllocationFailure;

  constructor(attempts: number) {
    const failure = Object.freeze({ reason: 'Exhausted' as const, attempts });
    super(`Token identity allocation exhausted after ${attempts} attempts`, {
      cause: failure,
    });
    this.name = 'TokenIdentityAllocationError';
    this.failure = failure;
  }
}

/** @internal Narrow dependency-injection seam for deterministic unit tests. */
export function createTokenIdFrom(generator: () => string): TokenId {
  return generator() as TokenId;
}

export function createTokenId(): TokenId {
  return createTokenIdFrom(generateId);
}

/** Allocate collision-free IDs against live and earlier planned identities. */
export function allocateTokenIds(
  count: number,
  reservedIds: Iterable<TokenId>,
  generator: () => string = generateId,
): readonly TokenId[] {
  const reserved = new Set(reservedIds);
  return allocateAvailableTokenIds(count, (id) => reserved.has(id), generator);
}

/** When the store owns an index, only the identities planned in this call need extra storage. */
export function allocateAvailableTokenIds(
  count: number,
  isOwned: (id: TokenId) => boolean,
  generator: () => string,
): readonly TokenId[] {
  const planned = new Set<TokenId>();
  const allocated: TokenId[] = [];
  for (let index = 0; index < count; index += 1) {
    let candidate: TokenId | undefined;
    for (
      let attempt = 0;
      attempt < TOKEN_ID_ALLOCATION_ATTEMPTS;
      attempt += 1
    ) {
      try {
        const next = parseTokenId(generator());
        assertWellFormedUtf16(next, 'tokenId');
        if (!planned.has(next) && !isOwned(next)) candidate = next;
      } catch {
        // Invalid candidates consume an attempt exactly like collisions.
      }
      if (candidate) break;
    }
    if (!candidate)
      throw new TokenIdentityAllocationError(TOKEN_ID_ALLOCATION_ATTEMPTS);
    planned.add(candidate);
    allocated.push(candidate);
  }
  return Object.freeze(allocated);
}

/** Validate an untyped persistence/protocol string at the TokenId boundary. */
export function parseTokenId(value: unknown): TokenId {
  assertValidIdentityString(value, 'tokenId');
  return value as TokenId;
}
