import type { FilteredVariableGroup } from '../../shared/types';
import { PickerVariableRow } from './PickerVariableRow';

interface PickerVariableListProps {
  groups: FilteredVariableGroup[];
  onSelect: (path: string) => void;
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
            <PickerVariableRow
              key={path}
              path={path}
              variable={variable}
              onClick={() => onSelect(path)}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
