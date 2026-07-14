import type { Variable, VariableType } from '../types';
import type { EvalContext } from '../source/evalSource';
import type { ParsedLiteral } from '../source/literalParsers';
import { hasSource } from '../predicates';

/**
 * Build an EvalContext from a flat variable context map.
 *
 * For each path, returns the primitive variable's source string so that
 * expression/reference evaluation can resolve `{path}` tokens transitively.
 */
export function makeEvalContext(
  context: ReadonlyMap<string, Variable>,
  visited: Set<string>,
  resolve?: (path: string, expectedType: VariableType) => ParsedLiteral | null,
): EvalContext {
  return {
    lookup: (path: string): string | null => {
      const v = context.get(path);
      if (!v) return null;
      return hasSource(v.value) ? v.value.source : null;
    },
    visited,
    resolve,
  };
}
