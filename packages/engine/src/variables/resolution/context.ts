import type { Variable } from '../types';
import type { EvalContext } from '../source/evalSource';

/**
 * Build an EvalContext from a flat variable context map.
 *
 * For each path, returns the primitive variable's source string so that
 * expression/reference evaluation can resolve `{path}` tokens transitively.
 */
export function makeEvalContext(
  context: ReadonlyMap<string, Variable>,
  visited: Set<string>,
): EvalContext {
  return {
    lookup: (path: string): string | null => {
      const v = context.get(path);
      if (!v) return null;
      // For primitive tokens: return the source string directly
      if ('source' in v.value && typeof (v.value as { source?: unknown }).source === 'string') {
        return (v.value as { source: string }).source;
      }
      return null;
    },
    visited,
  };
}
