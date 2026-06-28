import { Plus, ChevronDown } from 'lucide-react';
import type { VariableSet, VariableType } from '@repo/engine/variables';
import { VariableList } from '../../../shared/components/VariableList';
import type { UseVariableListActions } from '../../../shared/hooks';

interface ListViewProps {
  sets: readonly VariableSet[];
  activeSetId: string | null;
  onSelectSet: (id: string) => void;
  /** Drill into the EDIT view for an existing variable. */
  onEditVariable: (path: string) => void;
  /** Drill into the EDIT view in CREATE mode, optionally seeding the type. */
  onCreateVariable: (type?: VariableType) => void;
  /** Group/variable mutation handlers shared with the manager. */
  actions: UseVariableListActions;
}

/**
 * The root view of the variables popover — the BODY of the variables view
 * (set selector + create + the shared `VariableList`) MINUS its own header /
 * title (the popover host owns the chrome). Edit/create route to ViewStack
 * pushes (`onEditVariable` / `onCreateVariable`) instead of mounting a modal,
 * so the `anchor` argument the list callbacks pass is intentionally ignored —
 * a drill-down doesn't anchor.
 */
export function ListView({
  sets,
  activeSetId,
  onSelectSet,
  onEditVariable,
  onCreateVariable,
  actions,
}: ListViewProps) {
  return (
    <div className="flex flex-col min-h-0">
      {/* Create — pushes the edit view in create mode (no anchor needed). */}
      <div className="flex items-center px-3 py-2 shrink-0">
        <button
          type="button"
          onClick={() => onCreateVariable('color')}
          className="flex items-center gap-1 h-6 px-2 rounded-md text-[10px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
        >
          <Plus size={12} />
          New variable
        </button>
      </div>

      {/* Set selector — progressive: only when there's more than one set. A
       *  native labeled <select> (a11y via the wrapping <label>) overlaid on a
       *  styled pill, mirroring the panel. */}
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
              onChange={(e) => onSelectSet(e.target.value)}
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

      {/* The shared list, simple view (non-empty type groups only). Edit/create
       *  drill in; the `anchor` arg the callbacks pass is dropped. The empty
       *  state's own "Add Variable" button is suppressed — the persistent
       *  "New variable" button above is the single add affordance here. */}
      <VariableList
        setId={activeSetId}
        onEditVariable={(path) => onEditVariable(path)}
        onCreateVariable={(type) => onCreateVariable(type)}
        onDeleteVariable={actions.handleDeleteVariable}
        onRenameGroup={actions.handleRenameGroup}
        onDuplicateGroup={actions.handleDuplicateGroup}
        onDeleteGroup={actions.handleDeleteGroup}
        showEmptyGroups={false}
        hideEmptyStateAdd
      />
    </div>
  );
}
