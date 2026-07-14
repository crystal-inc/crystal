import { useMemo, useState } from 'react';
import { useVariableSets, useSetStatuses } from '@/features/editor/core/variables';
import { canBindVariable, type BindingTarget } from '@repo/engine/variables';
import type { FilteredVariableGroup } from '../../shared/types';

export function usePickerFilter(target: BindingTarget) {
  const sets = useVariableSets();
  const setStatuses = useSetStatuses();
  const [search, setSearch] = useState('');

  const groups = useMemo(() => {
    const result: FilteredVariableGroup[] = [];
    const q = search.toLowerCase();

    for (const [setId, set] of sets) {
      // Skip Inactive (disabled) sets — their variables can't be bound.
      // Skip Reference (source) sets — they contribute to `{ref}` resolution
      // but aren't direct binding sources, so shouldn't appear in the picker.
      const status = setStatuses.get(setId) ?? 'enabled';
      if (status !== 'enabled') continue;

      const variables: FilteredVariableGroup['variables'] = [];
      for (const variable of Object.values(set.variables)) {
        const key = variable.path ?? variable.name;
        if (!canBindVariable(variable, target)) continue;
        if (q && !key.toLowerCase().includes(q)) continue;
        variables.push({ path: key, variable });
      }
      if (variables.length > 0) {
        result.push({ setId, setName: set.name, variables });
      }
    }
    return result;
  }, [sets, setStatuses, target, search]);

  return { groups, search, setSearch };
}
