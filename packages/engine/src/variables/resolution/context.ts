import type { EvalContext } from '../source/evalSource';
import type { ParsedLiteral } from '../source/literalParsers';
import type { VariableType } from '../types';
import { hasSource } from '../predicates';
import { resolvedValueToParsedLiteral, type VariableResolutionMemo } from './references';
import type {
  VariableResolutionContext,
  VariableResolutionContextInput,
  VariableResolutionLookup,
} from './types';

export function asVariableResolutionContext(
  input: VariableResolutionContextInput,
): VariableResolutionContext {
  if (!('get' in input)) return input;
  const variables = input;
  return {
    lookup(path: string): VariableResolutionLookup {
      const variable = variables.get(path);
      return variable ? { kind: 'Found', variable } : { kind: 'Missing', path };
    },
  };
}

/**
 * Build an EvalContext from a flat variable context map.
 *
 * For each path, returns the primitive variable's source string so that
 * expression/reference evaluation can resolve `{path}` tokens transitively.
 */
export function makeEvalContext(
  input: VariableResolutionContextInput,
  visited: Set<string>,
  memo?: VariableResolutionMemo,
): EvalContext {
  const context = asVariableResolutionContext(input);
  return {
    lookup: (path) => {
      const found = context.lookup(path);
      if (found.kind !== 'Found') return found;
      return hasSource(found.variable.value)
        ? { kind: 'Found', source: found.variable.value.source }
        : { kind: 'Invalid', path, reason: 'Referenced variable has no scalar source' };
    },
    visited,
    resolveMemoized: memo && ((path, type) => memoizedLiteral(context, memo, path, type)),
  };
}

/**
 * Replay a memoized resolution as the literal a reference hop would have
 * produced — but only where doing so is provably identical to walking the
 * reference by hand. Every gate below marks a case where the two paths differ:
 *
 *  - the hop re-parses the referenced source under the REQUESTING type, while
 *    the memo was computed under the variable's own declared type;
 *  - the hop follows `source` only, and never applies the referenced
 *    variable's own modifier, which `resolveFromContext` does apply;
 *  - a variable without a scalar source is rejected by `lookup` outright.
 *
 * Returning `undefined` simply falls back to the uncached walk, so a missed
 * opportunity costs time, never correctness.
 */
function memoizedLiteral(
  context: VariableResolutionContext,
  memo: VariableResolutionMemo,
  path: string,
  type: VariableType,
): ParsedLiteral | undefined {
  const cached = memo.get(path);
  if (cached?.kind !== 'Resolved') return undefined;
  const found = context.lookup(path);
  if (found.kind !== 'Found') return undefined;
  const { variable } = found;
  if (variable.type !== type) return undefined;
  if (!hasSource(variable.value)) return undefined;
  if ((variable.value as { modifier?: unknown }).modifier !== undefined) return undefined;
  // `resolvedValueToParsedLiteral` maps every number to a px dimension, which
  // round-trips for dimensions but would drop a font weight's own literal tag.
  if (type === 'fontWeight') {
    return typeof cached.value === 'number'
      ? { type: 'fontWeight', value: cached.value }
      : undefined;
  }
  return resolvedValueToParsedLiteral(cached.value) ?? undefined;
}
