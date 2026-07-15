import type { Variable, VariableId } from '../types';
import { deepFreeze } from '@repo/shared';

export type ResolutionResult<T> =
  | { readonly kind: 'Resolved'; readonly value: T }
  | { readonly kind: 'Missing'; readonly path: string }
  | {
      readonly kind: 'Conflict';
      readonly path: string;
      readonly conflictingIds: readonly VariableId[];
    }
  | { readonly kind: 'Cycle'; readonly path: string; readonly cycle: readonly string[] }
  | { readonly kind: 'Invalid'; readonly path?: string; readonly reason: string };

export type VariableResolutionLookup =
  | { readonly kind: 'Found'; readonly variable: Variable }
  | { readonly kind: 'Missing'; readonly path: string }
  | {
      readonly kind: 'Conflict';
      readonly path: string;
      readonly conflictingIds: readonly VariableId[];
    };

export interface VariableResolutionContext {
  lookup(path: string): VariableResolutionLookup;
}

export type VariableResolutionContextInput =
  | ReadonlyMap<string, Variable>
  | VariableResolutionContext;

export function isResolved<T>(
  result: ResolutionResult<T>,
): result is Extract<ResolutionResult<T>, { readonly kind: 'Resolved' }> {
  return result.kind === 'Resolved';
}

export function freezeResolutionResult<T>(result: ResolutionResult<T>): ResolutionResult<T> {
  if (result.kind === 'Conflict') {
    return deepFreeze({ ...result, conflictingIds: [...result.conflictingIds] });
  }
  if (result.kind === 'Cycle') {
    return deepFreeze({ ...result, cycle: [...result.cycle] });
  }
  return deepFreeze({ ...result });
}
