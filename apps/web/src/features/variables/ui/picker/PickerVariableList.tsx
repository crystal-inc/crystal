import type { FilteredVariable } from '../../hooks/usePickerFilter';
import { PickerVariableRow } from './PickerVariableRow';

interface PickerVariableListProps {
  variables: FilteredVariable[];
  onSelect: (path: string) => void;
}

export function PickerVariableList({ variables, onSelect }: PickerVariableListProps) {
  if (variables.length === 0) {
    return (
      <div className="px-3 py-4 text-center text-[11px] text-[var(--foreground-muted)]">
        No matching variables
      </div>
    );
  }

  return (
    <div className="overflow-y-auto max-h-[200px]">
      {variables.map(({ path, variable }) => (
        <PickerVariableRow
          key={path}
          path={path}
          variable={variable}
          onClick={() => onSelect(path)}
        />
      ))}
    </div>
  );
}
