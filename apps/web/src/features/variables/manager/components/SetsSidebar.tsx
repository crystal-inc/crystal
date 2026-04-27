import { useCallback, useMemo, useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react/useMountEffect';
import { Plus, ChevronDown, ChevronRight } from 'lucide-react';
import { DragProvider } from '@repo/ui-kit/list/drag';
import { RenameDuplicateDeleteMenu } from '@/shared/components/RenameDuplicateDeleteMenu';
import { generateId } from '@repo/shared/utils/id';
import {
  useVariableSets,
  useVariableActions,
  useSetStatuses,
  useSetOrder,
  useOrderedSets,
} from '../../shared/hooks';
import { SetRow } from './SetRow';
import { DraggableRow } from '@/shared/components/DraggableRow';
import { useSetsDrag } from '../hooks/useSetsDrag';
import { buildSetsTree } from '../../shared/setsTree';
import { hasCollapsedAncestor } from '../../shared/domain/pathUtils';
import { CreateSetDialog } from './CreateSetDialog';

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
  useMountEffect(() => {
    if (activeSetId) return;
    const firstId = sets.keys().next().value;
    if (firstId) onActiveSetChange(firstId);
  });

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

  function handleConfirmCreate(name: string) {
    const id = generateId();
    addVariableSet({ id, name, variables: {} });
    onActiveSetChange(id);
    setIsCreating(false);
  }

  function handleCancelCreate() {
    setIsCreating(false);
  }

  const allOrderedSets = useOrderedSets();
  const orderedSets = useMemo(
    () => allOrderedSets.filter((set) => !searchMatches || searchMatches.has(set.id)),
    [allOrderedSets, searchMatches],
  );

  const tree = useMemo(
    () => buildSetsTree(orderedSets.map((s) => ({ id: s.id, name: s.name }))),
    [orderedSets],
  );

  // Local UI state: which folder paths are collapsed. Not persisted.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const toggleFolder = useCallback((path: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  // A node is hidden when ANY strict ancestor path is collapsed. For leaves,
  // the leaf's `parentPath` being collapsed also hides the leaf (the parent
  // folder wrapping its children).
  const visibleNodes = tree.filter((node) => {
    const path = node.kind === 'folder' ? node.path : node.parentPath;
    if (!path) return true;
    if (node.kind === 'leaf' && collapsed.has(path)) return false;
    return !hasCollapsedAncestor(path, collapsed, '/');
  });

  return (
    <div className="flex flex-col w-[180px] border-r border-[var(--panel-separator)]">
      <div className="flex-1 overflow-y-auto p-2 flex flex-col gap-0.5">
        <DragProvider onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
          {visibleNodes.map((node) => {
            if (node.kind === 'folder') {
              return (
                <SidebarFolderRow
                  key={`folder:${node.path}`}
                  label={node.label}
                  level={node.level}
                  collapsed={collapsed.has(node.path)}
                  onToggle={() => toggleFolder(node.path)}
                />
              );
            }
            const set = sets.get(node.setId);
            if (!set) return null;
            return (
              <DraggableRow
                key={set.id}
                id={set.id}
                dataAttribute="data-set-id"
                insertLineBefore={intent?.type === 'before' && intent.targetId === set.id}
                insertLineAfter={intent?.type === 'after' && intent.targetId === set.id}
              >
                <RenameDuplicateDeleteMenu
                  onRename={() => handleRename(set.id)}
                  onDuplicate={() => handleDuplicate(set.id)}
                  onDelete={() => handleDelete(set.id)}
                  disableDelete={sets.size <= 1}
                >
                  <SetRow
                    name={node.label}
                    level={node.level}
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
                </RenameDuplicateDeleteMenu>
              </DraggableRow>
            );
          })}
        </DragProvider>

        <CreateSetDialog
          open={isCreating}
          onCancel={handleCancelCreate}
          onCreate={handleConfirmCreate}
        />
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

interface SidebarFolderRowProps {
  label: string;
  level: number;
  collapsed: boolean;
  onToggle: () => void;
}

function SidebarFolderRow({ label, level, collapsed, onToggle }: SidebarFolderRowProps) {
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  return (
    <button
      type="button"
      onClick={onToggle}
      style={{ paddingLeft: 8 + 5 * level }}
      className="flex items-center gap-1.5 w-full pr-2 py-1 text-[11px] text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] rounded-md transition-colors"
    >
      <Chevron size={10} />
      <span className="truncate flex-1 text-left">{label}</span>
    </button>
  );
}
