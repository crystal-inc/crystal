import { useMemo, useState } from 'react';
import {
  useEnabledVariablePaths,
  useParticipatingVariableSets,
} from '@/features/editor/core/variables';
import { canBindVariable, type BindingTarget } from '@repo/engine/variables';
import type { FilteredVariableGroup } from '../../shared/types';

export function usePickerFilter(target: BindingTarget) {
  const sets = useParticipatingVariableSets();
  const enabledPaths = useEnabledVariablePaths();
  const [search, setSearch] = useState('');

  const groups = useMemo(() => {
    const result: FilteredVariableGroup[] = [];
    const q = search.toLowerCase();

    for (const [setId, set] of sets) {
      const variables: FilteredVariableGroup['variables'] = [];
      for (const variable of set.variables.values()) {
        const key = variable.path ?? variable.name;
        if (!enabledPaths.has(key)) continue;
        if (!canBindVariable(variable, target)) continue;
        if (q && !key.toLowerCase().includes(q)) continue;
        variables.push({ path: key, variable });
      }
      if (variables.length > 0) {
        result.push({ setId, setName: set.name, variables });
      }
    }
    return result;
  }, [sets, enabledPaths, target, search]);

  return { groups, search, setSearch };
}
