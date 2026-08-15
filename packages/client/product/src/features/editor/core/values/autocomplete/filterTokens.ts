import type {
  BindingTarget,
  VariableType,
  MaterializedVariableSet,
  Variable,
} from '@repo/engine/variables';
import {
  propertyTargetForBindingTarget,
  TOKEN_DOMAIN,
} from '@repo/engine/tokens';

export interface VariableMatch {
  path: string;
  setName: string;
  variable: Variable;
}

/** Canonical autocomplete matrix for a concrete Property target. */
export function compatibleTokenTypesForTarget(
  target: BindingTarget,
): readonly VariableType[] {
  return (
    TOKEN_DOMAIN.forProperty(propertyTargetForBindingTarget(target))?.types ??
    []
  );
}

/** Filter variables across all sets by query, compatible types, and excluded paths. */
export function filterVariables(
  sets: ReadonlyMap<string, MaterializedVariableSet>,
  options: {
    query?: string;
    compatibleTypes?: VariableType[];
    allowedPaths?: ReadonlySet<string>;
    excludePath?: string;
    limit?: number;
  },
): VariableMatch[] {
  const lower = options.query?.toLowerCase() ?? '';
  const results: VariableMatch[] = [];

  for (const [, set] of sets) {
    for (const variable of set.variables.values()) {
      const path = variable.path ?? variable.name;
      if (path === options.excludePath) continue;
      if (options.allowedPaths && !options.allowedPaths.has(path)) continue;
      if (
        options.compatibleTypes &&
        !options.compatibleTypes.includes(variable.type)
      )
        continue;
      if (lower && !path.toLowerCase().includes(lower)) continue;
      results.push({ path, setName: set.name, variable });
    }
  }

  return options.limit !== undefined
    ? results.slice(0, options.limit)
    : results;
}
