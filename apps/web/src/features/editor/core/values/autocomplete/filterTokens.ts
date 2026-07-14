import type { VariableType, VariableSet, Variable } from '@repo/engine/variables';

export interface VariableMatch {
  path: string;
  setName: string;
  variable: Variable;
}

/** Filter variables across all sets by query, compatible types, and excluded paths. */
export function filterVariables(
  sets: ReadonlyMap<string, VariableSet>,
  options: {
    query?: string;
    compatibleTypes?: VariableType[];
    excludePath?: string;
    limit?: number;
  },
): VariableMatch[] {
  const lower = options.query?.toLowerCase() ?? '';
  const results: VariableMatch[] = [];

  for (const [, set] of sets) {
    for (const variable of Object.values(set.variables)) {
      const path = variable.path ?? variable.name;
      if (path === options.excludePath) continue;
      if (options.compatibleTypes && !options.compatibleTypes.includes(variable.type)) continue;
      if (lower && !path.toLowerCase().includes(lower)) continue;
      results.push({ path, setName: set.name, variable });
    }
  }

  return options.limit !== undefined ? results.slice(0, options.limit) : results;
}
