import { useMemo, useState } from 'react';
import { useVariableSets } from '../../shared/hooks';
import { canBindVariable, type BindingTarget } from '@repo/engine/variables';
import type { FilteredVariable } from '../../shared/types';

export function usePickerFilter(target: BindingTarget) {
  const sets = useVariableSets();
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const result: FilteredVariable[] = [];
    const q = search.toLowerCase();

    for (const [, set] of sets) {
      for (const [key, variable] of Object.entries(set.variables)) {
        if (!canBindVariable(variable, target)) continue;
        if (q && !key.toLowerCase().includes(q)) continue;
        result.push({ path: key, variable });
      }
    }
    return result;
  }, [sets, target, search]);

  return { filtered, search, setSearch };
}
