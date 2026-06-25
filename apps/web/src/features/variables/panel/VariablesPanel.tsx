import { useMemo, useRef, useState } from 'react';
import { Plus, Maximize2, ChevronDown } from 'lucide-react';
import { cn } from '@repo/ui-kit/utils/cn';
import { useOrderedSets } from '@/features/editor/core/variables';
import { useVariableManagerVisibility } from '../manager/hooks/useVariableManagerVisibility';
import { useVariableListActions } from '../shared/hooks';
import { VariableList } from '../shared/components/VariableList';
import { EditVariableModal } from '../shared/components/EditVariableModal';
import { anchorFromTriggerRect } from '../shared/modalAnchor';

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
 * Progressive disclosure: a labeled `Set:` selector appears ONLY when the
 * workspace has more than one set; with a single set the view stays clean and
 * auto-uses it. Mode switching is deliberately absent — that lives in the
 * canvas-top `ModeSwitcher` bar, not here.
 */
export function VariablesPanel() {
  const sets = useOrderedSets();

  // Local selection, defaulting to the first set; kept valid as sets change
  // (a removed selected set falls back to the first). With one set this is
  // effectively that set; the selector below only renders for >1.
  const [selectedSetId, setSelectedSetId] = useState<string | null>(null);
  const activeSetId = useMemo(() => {
    const fallback = sets[0]?.id ?? null;
    if (selectedSetId && sets.some((s) => s.id === selectedSetId)) return selectedSetId;
    return fallback;
  }, [sets, selectedSetId]);

  const {
    editingPath,
    creatingType,
    anchor,
    startCreate,
    startEdit,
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
          onClick={(e) => {
            startCreate('color', anchorFromTriggerRect(e.currentTarget.getBoundingClientRect()));
          }}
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

      {/* Set selector — progressive: only when there's more than one set.
       *  A native labeled <select> (a11y via the wrapping <label>) overlaid on
       *  a styled pill, mirroring the manager's status dropdown pattern. */}
      {sets.length > 1 && (
        <label className="flex items-center gap-2 px-3 py-2 border-b border-[var(--panel-separator)] shrink-0">
          <span className="text-[10px] text-[var(--foreground-muted)] shrink-0">Set</span>
          <span
            className="relative flex items-center gap-1 h-6 px-2 rounded-md text-[11px] text-[var(--foreground)] flex-1 min-w-0"
            style={{ background: 'var(--panel-input-bg)' }}
          >
            <span className="truncate flex-1">
              {sets.find((s) => s.id === activeSetId)?.name ?? ''}
            </span>
            <ChevronDown size={11} className="text-[var(--foreground-muted)] shrink-0" />
            <select
              value={activeSetId ?? ''}
              onChange={(e) => setSelectedSetId(e.target.value)}
              aria-label="Set"
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            >
              {sets.map((set) => (
                <option key={set.id} value={set.id}>
                  {set.name}
                </option>
              ))}
            </select>
          </span>
        </label>
      )}

      {/* Body — the shared list, simple view (non-empty type groups only). */}
      <VariableList
        setId={activeSetId}
        onEditVariable={startEdit}
        onCreateVariable={startCreate}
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
          anchor={anchor ?? undefined}
        />
      )}

      {confirmDialog}
    </div>
  );
}
