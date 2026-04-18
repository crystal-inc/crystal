import { useEffect } from 'react';
import { Plus } from 'lucide-react';
import { generateId } from '@repo/shared/utils/id';
import { useVariableSets, useVariableActions } from '../../hooks';

interface SetsSidebarProps {
  activeSetId: string | null;
  onActiveSetChange: (id: string | null) => void;
}

function SetRow({
  name,
  selected,
  onClick,
}: {
  name: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={`w-full text-left px-3 py-1.5 text-[11px] rounded-md truncate transition-colors ${
        selected
          ? 'bg-[var(--surface-hover)] text-[var(--foreground)]'
          : 'text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)]'
      }`}
      onClick={onClick}
    >
      {name}
    </button>
  );
}

export function SetsSidebar({ activeSetId, onActiveSetChange }: SetsSidebarProps) {
  const sets = useVariableSets();
  const { addVariableSet } = useVariableActions();

  // Auto-select first set on initial mount only
  useEffect(() => {
    if (activeSetId) return;
    const firstId = sets.keys().next().value;
    if (firstId) onActiveSetChange(firstId);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleAddSet = () => {
    const id = generateId();
    addVariableSet({ id, name: 'New Set', variables: {} });
    onActiveSetChange(id);
  };

  return (
    <div className="flex flex-col w-[180px] border-r border-[var(--panel-separator)] overflow-y-auto">
      <div className="flex-1 p-2 flex flex-col gap-0.5">
        {[...sets.values()].map((set) => (
          <SetRow
            key={set.id}
            name={set.name}
            selected={set.id === activeSetId}
            onClick={() => onActiveSetChange(set.id)}
          />
        ))}
      </div>

      <div className="p-2 border-t border-[var(--panel-separator)]">
        <button
          className="flex items-center gap-1.5 w-full px-3 py-1.5 text-[11px] text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] rounded-md transition-colors"
          onClick={handleAddSet}
        >
          <Plus size={12} />
          Add Set
        </button>
      </div>
    </div>
  );
}
