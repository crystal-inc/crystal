import { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, Check, X } from 'lucide-react';
import { ContextMenu } from '@repo/ui-kit/overlays/ContextMenu';
import { DragProvider } from '@repo/ui-kit/list/drag';
import { generateId } from '@repo/shared/utils/id';
import type { VariableSet } from '@repo/engine/variables';
import {
  useVariableSets,
  useVariableActions,
  useSetStatuses,
  useSetOrder,
} from '../../shared/hooks';
import { SetRow } from './SetRow';
import { DraggableSetRow } from './DraggableSetRow';
import { useSetsDrag } from '../hooks/useSetsDrag';

interface SetsSidebarProps {
  activeSetId: string | null;
  onActiveSetChange: (id: string | null) => void;
  /** When provided, only show matching sets. Map<setId, matchCount>. Undefined = show all. */
  searchMatches?: Map<string, number>;
}

export function SetsSidebar({ activeSetId, onActiveSetChange, searchMatches }: SetsSidebarProps) {
  const sets = useVariableSets();
  const setOrder = useSetOrder();
  const setStatuses = useSetStatuses();
  const {
    addVariableSet,
    updateVariableSet,
    removeVariableSet,
    reorderVariableSets,
    setVariableSetStatus,
  } = useVariableActions();
  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [renamingSetId, setRenamingSetId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  // Stable getter for current order — read via ref so drag callback isn't
  // rebuilt on every order change.
  const setOrderRef = useRef(setOrder);
  setOrderRef.current = setOrder;
  const getSetOrder = useCallback(() => setOrderRef.current, []);

  const { intent, handleDragStart, handleDragEnd } = useSetsDrag(
    reorderVariableSets,
    getSetOrder,
  );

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
    if (renameValue.trim()) {
      updateVariableSet(renamingSetId, { name: renameValue });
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
    if (!newName.trim()) return;
    const id = generateId();
    addVariableSet({ id, name: newName, variables: {} });
    onActiveSetChange(id);
    setIsCreating(false);
    setNewName('');
  }

  function handleCancelCreate() {
    setIsCreating(false);
    setNewName('');
  }

  const orderedSets = setOrder
    .map((id) => sets.get(id))
    .filter((s): s is VariableSet => !!s)
    .filter((set) => !searchMatches || searchMatches.has(set.id));

  return (
    <div className="flex flex-col w-[180px] border-r border-[var(--panel-separator)]">
      <div className="flex-1 overflow-y-auto p-2 flex flex-col gap-0.5">
        <DragProvider onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
          {orderedSets.map((set) => (
            <DraggableSetRow
              key={set.id}
              setId={set.id}
              insertLineBefore={intent?.type === 'before' && intent.targetId === set.id}
              insertLineAfter={intent?.type === 'after' && intent.targetId === set.id}
            >
              <ContextMenu>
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
                    badge={searchMatches ? String(searchMatches.get(set.id) ?? 0) : undefined}
                    status={setStatuses.get(set.id)}
                    onStatusChange={(next) => setVariableSetStatus(set.id, next)}
                    draggable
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
            </DraggableSetRow>
          ))}
        </DragProvider>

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
