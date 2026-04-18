import { useMemo, useState } from 'react';
import { useVariableSets } from '../../shared/hooks';
import { canBindVariable, type BindingTarget } from '@repo/engine/variables';
import type { FilteredVariableGroup } from '../../shared/types';

export function usePickerFilter(target: BindingTarget) {
  const sets = useVariableSets();
  const [search, setSearch] = useState('');

  const groups = useMemo(() => {
    const result: FilteredVariableGroup[] = [];
    const q = search.toLowerCase();

    for (const [, set] of sets) {
      const variables: FilteredVariableGroup['variables'] = [];
      for (const [key, variable] of Object.entries(set.variables)) {
        if (!canBindVariable(variable, target)) continue;
        if (q && !key.toLowerCase().includes(q)) continue;
        variables.push({ path: key, variable });
      }
      if (variables.length > 0) {
        result.push({ setName: set.name, variables });
      }
    }
    return result;
  }, [sets, target, search]);

  return { groups, search, setSearch };
}
