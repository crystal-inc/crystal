import { useEffect, useRef, useState } from 'react';
import { Plus, Check, X } from 'lucide-react';
import { ContextMenu } from '@repo/ui-kit/overlays/ContextMenu';
import { generateId } from '@repo/shared/utils/id';
import { useVariableSets, useVariableActions } from '../../shared/hooks';

interface SetsSidebarProps {
  activeSetId: string | null;
  onActiveSetChange: (id: string | null) => void;
}

function SetRow({
  name,
  selected,
  isRenaming,
  renameValue,
  onRenameChange,
  onRenameCommit,
  onRenameCancel,
  onClick,
}: {
  name: string;
  selected: boolean;
  isRenaming: boolean;
  renameValue: string;
  onRenameChange: (value: string) => void;
  onRenameCommit: () => void;
  onRenameCancel: () => void;
  onClick: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isRenaming) inputRef.current?.select();
  }, [isRenaming]);

  if (isRenaming) {
    return (
      <input
        ref={inputRef}
        className="w-full h-7 px-3 py-1.5 text-[11px] rounded-md bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
        value={renameValue}
        onChange={(e) => onRenameChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onRenameCommit();
          if (e.key === 'Escape') onRenameCancel();
        }}
        onBlur={onRenameCommit}
        autoFocus
      />
    );
  }

  return (
    <button
      type="button"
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
  const { addVariableSet, updateVariableSet, removeVariableSet } = useVariableActions();
  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [renamingSetId, setRenamingSetId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  // Auto-select first set on initial mount only
  useEffect(() => {
    if (activeSetId) return;
    const firstId = sets.keys().next().value;
    if (firstId) onActiveSetChange(firstId);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function handleRename(setId: string) {
    const set = sets.get(setId);
    if (!set) return;
    setRenamingSetId(setId);
    setRenameValue(set.name);
  }

  function commitRename() {
    if (!renamingSetId) return;
    const trimmed = renameValue.trim();
    if (trimmed) {
      updateVariableSet(renamingSetId, { name: trimmed });
    }
    setRenamingSetId(null);
    setRenameValue('');
  }

  function handleDuplicate(setId: string) {
    const set = sets.get(setId);
    if (!set) return;
    const newSet = {
      id: generateId(),
      name: `${set.name} copy`,
      variables: structuredClone(set.variables),
    };
    addVariableSet(newSet);
    onActiveSetChange(newSet.id);
  }

  function handleDelete(setId: string) {
    if (sets.size <= 1) return;
    removeVariableSet(setId);
    if (activeSetId === setId) {
      const remaining = [...sets.keys()].filter((id) => id !== setId);
      onActiveSetChange(remaining[0] ?? null);
    }
  }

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
          <ContextMenu key={set.id}>
            <ContextMenu.Trigger>
              <SetRow
                name={set.name}
                selected={set.id === activeSetId}
                isRenaming={renamingSetId === set.id}
                renameValue={renameValue}
                onRenameChange={setRenameValue}
                onRenameCommit={commitRename}
                onRenameCancel={() => {
                  setRenamingSetId(null);
                  setRenameValue('');
                }}
                onClick={() => onActiveSetChange(set.id)}
              />
            </ContextMenu.Trigger>
            <ContextMenu.Content>
              <ContextMenu.Item onSelect={() => handleRename(set.id)}>Rename</ContextMenu.Item>
              <ContextMenu.Item onSelect={() => handleDuplicate(set.id)}>Duplicate</ContextMenu.Item>
              <ContextMenu.Separator />
              <ContextMenu.Item onSelect={() => handleDelete(set.id)} destructive disabled={sets.size <= 1}>
                Delete
              </ContextMenu.Item>
            </ContextMenu.Content>
          </ContextMenu>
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
            <button type="button" onClick={handleConfirmCreate} className="p-0.5 rounded hover:bg-[var(--surface-hover)]">
              <Check size={11} className="text-[var(--foreground-muted)]" />
            </button>
            <button type="button" onClick={handleCancelCreate} className="p-0.5 rounded hover:bg-[var(--surface-hover)]">
              <X size={11} className="text-[var(--foreground-muted)]" />
            </button>
          </div>
        )}
      </div>

      <div className="p-2 border-t border-[var(--panel-separator)]">
        <button
          type="button"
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
