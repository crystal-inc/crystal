import { useMemo, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Plus, ChevronDown, ChevronRight } from '@repo/ui-kit/icons';
import { DragProvider } from '@repo/ui-kit/list/drag';
import { RenameDuplicateDeleteMenu } from '@/shared/components/RenameDuplicateDeleteMenu';
import { generateId } from '@repo/shared';
import {
  useVariableSets,
  useVariableActions,
  useSetStatuses,
} from '@/features/editor/core/variables';
import { SetRow } from './SetRow';
import { DraggableRow } from '@/shared/components/DraggableRow';
import { useNotifiedAction, useTokenSetTree } from '../../shared/hooks';
import { CreateSetDialog } from './CreateSetDialog';

interface SetsSidebarProps {
  activeSetId: string | null;
  onActiveSetChange: (id: string | null) => void;
  /** When provided, only show matching sets. Map<setId, matchCount>. Undefined = show all. */
  searchMatches?: Map<string, number>;
}

export function SetsSidebar({ activeSetId, onActiveSetChange, searchMatches }: SetsSidebarProps) {
  const sets = useVariableSets();
  const setStatuses = useSetStatuses();
  const { addVariableSet, updateVariableSet, removeVariableSet, setVariableSetStatus } =
    useVariableActions();
  const run = useNotifiedAction();
  const [isCreating, setIsCreating] = useState(false);
  const [renamingSetId, setRenamingSetId] = useState<string | null>(null);

  // The cascade order, the `/`-folder tree, collapse state and both reorder
  // affordances are shared with the basic panel — one derivation, so the two
  // surfaces cannot show different orders for the same document.
  const visibleSetIds = useMemo(
    () => (searchMatches ? new Set(searchMatches.keys()) : undefined),
    [searchMatches],
  );
  const { setOrder, visibleNodes, isFolderCollapsed, toggleFolder, drag } =
    useTokenSetTree({ visibleSetIds });

  // Auto-select first set on initial mount only
  useMountEffect(() => {
    if (activeSetId) return;
    const firstId = sets.keys().next().value;
    if (firstId) onActiveSetChange(firstId);
  });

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
    if (await run('duplicate variable set', () => addVariableSet(newSet))) {
      onActiveSetChange(newSet.id);
    }
  }

  async function handleDelete(setId: string) {
    if (sets.size <= 1) return;
    if (!(await run('delete variable set', () => removeVariableSet(setId)))) return;
    if (activeSetId !== setId) return;
    const remaining = setOrder.filter((id) => id !== setId);
    onActiveSetChange(remaining[0] ?? null);
  }

  async function handleConfirmCreate(name: string): Promise<boolean> {
    const id = generateId();
    const created = await run('create variable set', () =>
      addVariableSet({ id, name, variables: {} }),
    );
    if (!created) return false;
    onActiveSetChange(id);
    setIsCreating(false);
    return true;
  }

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
        <DragProvider onDragStart={drag.handleDragStart} onDragEnd={drag.handleDragEnd}>
          {visibleNodes.map((node) => {
            if (node.kind === 'folder') {
              return (
                <SidebarFolderRow
                  key={`folder:${node.path}`}
                  label={node.label}
                  level={node.level}
                  collapsed={isFolderCollapsed(node.path)}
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
                insertLineBefore={
                  drag.intent?.type === 'before' && drag.intent.targetId === set.id
                }
                insertLineAfter={
                  drag.intent?.type === 'after' && drag.intent.targetId === set.id
                }
              >
                <SetRow
                  name={node.label}
                  level={node.level}
                  selected={set.id === activeSetId}
                  isRenaming={renamingSetId === set.id}
                  onRename={(next) =>
                    run('rename variable set', () =>
                      updateVariableSet(set.id, { name: next }),
                    )
                  }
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
                      onRename={() => setRenamingSetId(set.id)}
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
          onCancel={() => setIsCreating(false)}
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
