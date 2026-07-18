import type { EvalContext } from '../source/evalSource';
import { hasSource } from '../predicates';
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
  };
}
