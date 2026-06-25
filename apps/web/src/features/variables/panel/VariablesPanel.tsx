import { useRef } from 'react';
import { Plus, Maximize2 } from 'lucide-react';
import { cn } from '@repo/ui-kit/utils/cn';
import { useVariableSets } from '@/features/editor/core/variables';
import { useVariableManagerVisibility } from '../manager/hooks/useVariableManagerVisibility';
import { useVariableListActions } from '../shared/hooks';
import { VariableList } from '../shared/components/VariableList';
import { EditVariableModal } from '../shared/components/EditVariableModal';

/**
 * Simple, placement-agnostic inline view of the workspace variables — the
 * Variables 2.0 panel. Deliberately the SHALLOW counterpart to the advanced
 * `VariableManager` modal: no sets sidebar, no JSON/import/export/bulk/modes.
 * It defaults to the first variable set (the seeded `global` set) and renders
 * the SHARED `VariableList` for it, wired to the SHARED `useVariableListActions`
 * handlers — exactly one source of truth shared with the manager.
 *
 * Placement-agnostic: no left/right assumptions, no side-tied fixed widths. The
 * host decides where it lives; the panel fills whatever column it's dropped in.
 *
 * A labeled set selector (for workspaces with >1 set) and the pop-out anchor
 * fix arrive in later Variables 2.0 tasks — this shell intentionally stops at
 * "view + edit + create the active set, with an escape hatch to the manager".
 */
export function VariablesPanel() {
  const sets = useVariableSets();
  // First set by insertion order — the seeded `global` set in a fresh doc.
  // A labeled selector for multi-set workspaces is a later task.
  const activeSetId = sets.keys().next().value ?? null;

  const {
    editingPath,
    creatingType,
    setEditingPath,
    setCreatingType,
    handleCloseEdit,
    handleDeleteVariable,
    handleRenameGroup,
    handleDuplicateGroup,
    handleDeleteGroup,
    confirmDialog,
  } = useVariableListActions(activeSetId);
  const showEditModal = editingPath !== null || creatingType !== null;

  const { toggle } = useVariableManagerVisibility();
  const popOutRef = useRef<HTMLButtonElement>(null);

  return (
    <div className="flex flex-col min-h-0 flex-1">
      {/* Header — title + create + pop-out escape hatch. Mirrors the manager's
       *  header chrome without its domain tools. */}
      <div className="flex items-center gap-1 px-3 py-2 border-b border-[var(--panel-separator)] shrink-0">
        <span className="text-[11px] font-semibold text-[var(--foreground)] flex-1">Variables</span>

        <button
          type="button"
          onClick={() => setCreatingType('color')}
          className="flex items-center gap-1 h-6 px-2 rounded-md text-[10px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
        >
          <Plus size={12} />
          New token
        </button>

        <button
          ref={popOutRef}
          type="button"
          title="Open in manager"
          aria-label="Open in manager"
          onClick={() => toggle(popOutRef)}
          className={cn(
            'p-1 rounded-md transition-colors',
            'text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]',
          )}
        >
          <Maximize2 size={12} />
        </button>
      </div>

      {/* Body — the shared list, simple view (non-empty type groups only). */}
      <VariableList
        setId={activeSetId}
        onEditVariable={setEditingPath}
        onCreateVariable={setCreatingType}
        onDeleteVariable={handleDeleteVariable}
        onRenameGroup={handleRenameGroup}
        onDuplicateGroup={handleDuplicateGroup}
        onDeleteGroup={handleDeleteGroup}
        showEmptyGroups={false}
      />

      {showEditModal && activeSetId && (
        <EditVariableModal
          setId={activeSetId}
          editPath={editingPath}
          defaultType={creatingType}
          onClose={handleCloseEdit}
        />
      )}

      {confirmDialog}
    </div>
  );
}
