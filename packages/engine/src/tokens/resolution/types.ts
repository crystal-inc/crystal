import type { Token, TokenId } from '../types';
import { deepFreeze } from '@repo/shared';

export type ResolutionResult<T> =
  | { readonly kind: 'Resolved'; readonly value: T }
  | { readonly kind: 'Missing'; readonly path: string }
  | {
      readonly kind: 'Conflict';
      readonly path: string;
      readonly conflictingIds: readonly TokenId[];
    }
  | {
      readonly kind: 'Cycle';
      readonly path: string;
      readonly cycle: readonly string[];
    }
  | {
      readonly kind: 'Invalid';
      readonly path?: string;
      readonly reason: string;
    };

export type TokenResolutionLookup =
  | { readonly kind: 'Found'; readonly token: Token }
  | { readonly kind: 'Missing'; readonly path: string }
  | {
      readonly kind: 'Conflict';
      readonly path: string;
      readonly conflictingIds: readonly TokenId[];
    };

export interface TokenResolutionContext {
  lookup(path: string): TokenResolutionLookup;
  /**
   * The document's base font size — what a `rem` in this context is worth.
   *
   * It lives HERE, beside `lookup`, because it is the same kind of fact: both
   * describe the document being resolved against, and neither is a property of
   * the value being resolved. Threading it as one more optional trailing
   * argument through `resolveTokenValue` / `resolveFromContext` /
   * `resolveCompositeTokenValue` is exactly how it came to be dropped on the
   * read path while the write path carried it, and an argument a caller can
   * forget is not a setting the document has.
   *
   * Absent means there is no document to ask — a bare `ReadonlyMap<path, Token>`
   * has no settings — and the resolver falls back to `DEFAULT_BASE_FONT_SIZE`.
   */
  readonly baseFontSize?: number;
}

export type TokenResolutionContextInput =
  | ReadonlyMap<string, Token>
  | TokenResolutionContext;

export function isResolved<T>(
  result: ResolutionResult<T>,
): result is Extract<ResolutionResult<T>, { readonly kind: 'Resolved' }> {
  return result.kind === 'Resolved';
}

export function freezeResolutionResult<T>(
  result: ResolutionResult<T>,
): ResolutionResult<T> {
  if (result.kind === 'Conflict') {
    return deepFreeze({
      ...result,
      conflictingIds: [...result.conflictingIds],
    });
  }
  if (result.kind === 'Cycle') {
    return deepFreeze({ ...result, cycle: [...result.cycle] });
  }
  return deepFreeze({ ...result });
}
