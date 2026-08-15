import { useCallback, useMemo, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Plus, ChevronDown, ChevronRight } from '@repo/ui-kit/icons';
import { DragProvider } from '@repo/ui-kit/list/drag';
import { RenameDuplicateDeleteMenu } from '@/shared/components/RenameDuplicateDeleteMenu';
import { generateId } from '@repo/shared';
import {
  useVariableSets,
  useVariableActions,
  useSetStatuses,
  useSetOrder,
  useOrderedSets,
} from '@/features/editor/core/variables';
import { SetRow } from './SetRow';
import { DraggableRow } from '@/shared/components/DraggableRow';
import { useSetsDrag } from '../hooks/useSetsDrag';
import { buildSetsTree } from '../../shared/setsTree';
import { hasCollapsedAncestor } from '../../shared/domain/pathUtils';
import { CreateSetDialog } from './CreateSetDialog';
import { notify } from '@repo/ui-kit/feedback/notify';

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

  // Fresh-order getter for the drag-end commit. No ref/identity-stability dance
  // needed: `DragProvider` reads `onDragEnd` through its own `callbacksRef`, so
  // a getter that changes each render never churns the drag manager.
  const getSetOrder = useCallback(() => setOrder, [setOrder]);

  const { intent, handleDragStart, handleDragEnd } = useSetsDrag(reorderVariableSets, getSetOrder);

  // Auto-select first set on initial mount only
  useMountEffect(() => {
    if (activeSetId) return;
    const firstId = sets.keys().next().value;
    if (firstId) onActiveSetChange(firstId);
  });

  function handleRename(setId: string) {
    if (!sets.get(setId)) return;
    setRenamingSetId(setId);
  }

  async function handleDuplicate(setId: string) {
    const set = sets.get(setId);
    if (!set) return;
    const newSet = {
      id: generateId(),
      name: `${set.name} copy`,
      variables: Object.fromEntries(
        [...set.variables].map(([id, variable]) => [id, structuredClone(variable)]),
      ),
    };
    try {
      await addVariableSet(newSet);
      onActiveSetChange(newSet.id);
    } catch {
      notify('Could not duplicate variable set', { error: true });
    }
  }

  async function handleDelete(setId: string) {
    if (sets.size <= 1) return;
    try {
      await removeVariableSet(setId);
      if (activeSetId === setId) {
        const remaining = [...sets.keys()].filter((id) => id !== setId);
        onActiveSetChange(remaining[0] ?? null);
      }
    } catch {
      notify('Could not delete variable set', { error: true });
    }
  }

  async function handleConfirmCreate(name: string): Promise<boolean> {
    const id = generateId();
    try {
      await addVariableSet({ id, name, variables: {} });
      onActiveSetChange(id);
      setIsCreating(false);
      return true;
    } catch {
      notify('Could not create variable set', { error: true });
      return false;
    }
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
    <div
      className="flex flex-col w-[180px] rounded-lg overflow-hidden border border-[var(--panel-separator)]"
      style={{ background: 'var(--app-surface-bg)' }}
    >
      {/* Sidebar header — mirrors the right-panel `Section` pattern: label
       *  on the left, `+` action on the right, hairline below. */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--panel-separator)] shrink-0">
        <span className="text-section-label font-semibold text-[var(--foreground-secondary)]">
          Sets
        </span>
        <button
          type="button"
          onClick={() => setIsCreating(true)}
          aria-label="Add set"
          className="flex items-center justify-center w-5 h-5 rounded-md cursor-pointer text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
        >
          <Plus size={14} />
        </button>
      </div>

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
                <SetRow
                  name={node.label}
                  level={node.level}
                  selected={set.id === activeSetId}
                  isRenaming={renamingSetId === set.id}
                  onRename={async (next) => {
                    try {
                      await updateVariableSet(set.id, { name: next });
                      return true;
                    } catch {
                      notify('Could not rename variable set', { error: true });
                      return false;
                    }
                  }}
                  onRenameDone={() => setRenamingSetId(null)}
                  onClick={() => onActiveSetChange(set.id)}
                  badge={searchMatches ? String(searchMatches.get(set.id) ?? 0) : undefined}
                  status={setStatuses.get(set.id)}
                  onStatusChange={(next) => setVariableSetStatus(set.id, next)}
                  draggable
                  // The row menu wraps only the NAME button: a ContextMenu
                  // nested inside another one's trigger is read as a submenu
                  // and never opens, which would make the status control's
                  // own "Reference only" entry unreachable here.
                  menu={(nameButton) => (
                    <RenameDuplicateDeleteMenu
                      className="flex flex-1 min-w-0"
                      onRename={() => handleRename(set.id)}
                      onDuplicate={() => void handleDuplicate(set.id)}
                      onDelete={() => void handleDelete(set.id)}
                      disableDelete={sets.size <= 1}
                    >
                      {nameButton}
                    </RenameDuplicateDeleteMenu>
                  )}
                />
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
      className="flex items-center gap-1.5 w-full pr-2 py-1 text-label text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] rounded-md transition-colors"
    >
      <Chevron size={10} />
      <span className="truncate flex-1 text-left">{label}</span>
    </button>
  );
}
