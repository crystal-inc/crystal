import { useMemo, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Plus } from '@repo/ui-kit/icons';
import { RenameDuplicateDeleteMenu } from '@/shared/components/RenameDuplicateDeleteMenu';
import { generateId } from '@repo/shared';
import { useVariableSets, useVariableActions } from '@/features/editor/core/variables';
import { CreateSetDialog } from '../../shared/components/CreateSetDialog';
import { TokenSetList } from '../../shared/components/TokenSetList';
import { runNotifiedAction } from '../../shared/domain/runNotifiedAction';

interface SetsSidebarProps {
  activeSetId: string | null;
  onActiveSetChange: (id: string | null) => void;
  /** When provided, only show matching sets. Map<setId, matchCount>. Undefined = show all. */
  searchMatches?: Map<string, number>;
}

export function SetsSidebar({ activeSetId, onActiveSetChange, searchMatches }: SetsSidebarProps) {
  const sets = useVariableSets();
  const { addVariableSet } = useVariableActions();
  const [isCreating, setIsCreating] = useState(false);

  // The list itself — cascade order, folder tree, drag reorder, selection,
  // rename and the status control — is shared with the basic panel, so the two
  // surfaces cannot render the same document two ways. Only this sidebar's
  // chrome and its row-menu contents are local.
  const visibleSetIds = useMemo(
    () => (searchMatches ? new Set(searchMatches.keys()) : undefined),
    [searchMatches],
  );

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
    if (await runNotifiedAction('duplicate Token Set', () => addVariableSet(newSet))) {
      onActiveSetChange(newSet.id);
    }
  }

  async function handleConfirmCreate(name: string): Promise<boolean> {
    const id = generateId();
    const created = await runNotifiedAction('create Token Set', () =>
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
        <TokenSetList
          activeSetId={activeSetId}
          onSelectSet={onActiveSetChange}
          onActiveSetDeleted={(remaining) => onActiveSetChange(remaining[0] ?? null)}
          visibleSetIds={visibleSetIds}
          badge={(setId) =>
            searchMatches ? String(searchMatches.get(setId) ?? 0) : undefined
          }
          // The row menu wraps only the NAME button: a ContextMenu nested
          // inside another one's trigger is read as a submenu and never opens,
          // which would make the status control's own "Reference only" entry
          // unreachable here.
          renderRowMenu={({ setId, setCount, startRename, deleteSet }, nameButton) => (
              <RenameDuplicateDeleteMenu
                className="flex flex-1 min-w-0"
                onRename={startRename}
                onDuplicate={() => void handleDuplicate(setId)}
                onDelete={() => void deleteSet()}
                disableDelete={setCount <= 1}
            >
              {nameButton}
            </RenameDuplicateDeleteMenu>
          )}
        />

        <CreateSetDialog
          open={isCreating}
          onCancel={() => setIsCreating(false)}
          onCreate={handleConfirmCreate}
        />
      </div>
    </div>
  );
}
