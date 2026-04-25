import type { VariableType } from '@repo/engine/variables';
import type { FilteredVariableGroup } from '../../shared/types';
import { VariableRow } from '../../shared/components/VariableRow';

interface PickerVariableListProps {
  groups: FilteredVariableGroup[];
  onSelect: (variable: { name: string; type: VariableType }) => void;
}

export function PickerVariableList({ groups, onSelect }: PickerVariableListProps) {
  if (groups.length === 0) {
    return (
      <div className="px-3 py-4 text-center text-[11px] text-[var(--foreground-muted)]">
        No matching variables
      </div>
    );
  }

  return (
    <div className="overflow-y-auto max-h-[200px]">
      {groups.map((group) => (
        <div key={group.setName}>
          <div className="px-3 py-1 text-[10px] font-medium text-[var(--foreground-muted)] uppercase tracking-wider">
            {group.setName}
          </div>
          {group.variables.map(({ path, variable }) => (
            <VariableRow
              key={path}
              path={path}
              variable={variable}
              variant="row"
              onClick={() => onSelect({ name: path, type: variable.type })}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
