import { useEffect, useState } from 'react';
import { Plus, Check, X } from 'lucide-react';
import { generateId } from '@repo/shared/utils/id';
import { useVariableSets, useVariableActions } from '../../shared/hooks';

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
  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState('');

  // Auto-select first set on initial mount only
  useEffect(() => {
    if (activeSetId) return;
    const firstId = sets.keys().next().value;
    if (firstId) onActiveSetChange(firstId);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function handleConfirmCreate() {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const id = generateId();
    addVariableSet({ id, name: trimmed, variables: {} });
    onActiveSetChange(id);
    setIsCreating(false);
    setNewName('');
  }

  function handleCancelCreate() {
    setIsCreating(false);
    setNewName('');
  }

  return (
    <div className="flex flex-col w-[180px] border-r border-[var(--panel-separator)]">
      <div className="flex-1 overflow-y-auto p-2 flex flex-col gap-0.5">
        {[...sets.values()].map((set) => (
          <SetRow
            key={set.id}
            name={set.name}
            selected={set.id === activeSetId}
            onClick={() => onActiveSetChange(set.id)}
          />
        ))}

        {isCreating && (
          <div className="flex items-center gap-1 px-1 py-0.5">
            <input
              className="flex-1 h-6 px-2 rounded text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleConfirmCreate();
                if (e.key === 'Escape') handleCancelCreate();
              }}
              placeholder="Set name"
              autoFocus
            />
            <button onClick={handleConfirmCreate} className="p-0.5 rounded hover:bg-[var(--surface-hover)]">
              <Check size={11} className="text-[var(--foreground-muted)]" />
            </button>
            <button onClick={handleCancelCreate} className="p-0.5 rounded hover:bg-[var(--surface-hover)]">
              <X size={11} className="text-[var(--foreground-muted)]" />
            </button>
          </div>
        )}
      </div>

      <div className="p-2 border-t border-[var(--panel-separator)]">
        <button
          className="flex items-center gap-1.5 w-full px-3 py-1.5 text-[11px] text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] rounded-md transition-colors"
          onClick={() => setIsCreating(true)}
        >
          <Plus size={12} />
          Add Set
        </button>
      </div>
    </div>
  );
}
