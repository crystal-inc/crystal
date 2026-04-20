import type { Variable } from '../types';
import type { BindingTarget } from '../binding/targets';
import { inferFromScopes, inferFromBinding, DEFAULT_SUBTYPE } from './dimension-split';

/**
 * Promote a legacy `dimension`-typed variable to a specific subtype based on
 * (1) explicit scope tags, (2) binding sites, or (3) a `spacing` fallback.
 * Strips legacy scope tags from the result — the subtype carries the semantic.
 * Non-dimension variables are returned unchanged.
 */
export function promoteLegacyDimension(
  variable: Variable,
  bindingHints: BindingTarget[],
): Variable {
  if (variable.type !== 'dimension') return variable;

  const fromScope = inferFromScopes(variable.scopes);
  if (fromScope) {
    const { scopes: _scopes, ...rest } = variable;
    return { ...rest, type: fromScope };
  }

  for (const target of bindingHints) {
    const inferred = inferFromBinding(target);
    if (inferred) {
      const { scopes: _scopes, ...rest } = variable;
      return { ...rest, type: inferred };
    }
  }

  const { scopes: _scopes, ...rest } = variable;
  return { ...rest, type: DEFAULT_SUBTYPE };
}
