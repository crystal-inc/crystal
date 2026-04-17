import { useMemo, useState } from 'react';
import { useVariableSets } from './useVariables';
import { canBindVariable, type BindingTarget, type Variable } from '@repo/engine/variables';

export interface FilteredVariable {
  path: string;
  variable: Variable;
}

export function usePickerFilter(target: BindingTarget) {
  const sets = useVariableSets();
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const result: FilteredVariable[] = [];
    const q = search.toLowerCase();

    for (const [, set] of sets) {
      for (const [key, variable] of Object.entries(set.variables)) {
        if (!canBindVariable(variable, target)) continue;
        const path = `${set.name}.${key}`;
        if (q && !path.toLowerCase().includes(q)) continue;
        result.push({ path, variable });
      }
    }
    return result;
  }, [sets, target, search]);

  return { filtered, search, setSearch };
}
