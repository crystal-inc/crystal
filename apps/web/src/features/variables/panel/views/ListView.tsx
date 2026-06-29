import { Plus, ChevronDown } from 'lucide-react';
import type { VariableSet, VariableType } from '@repo/engine/variables';
import { VariableList } from '../../shared/components/VariableList';
import { anchorBesideTrigger } from '../../shared/modalAnchor';
import type { UseVariableListActions } from '../../shared/hooks';

/** Trigger-relative point used to anchor the edit/create modal beside the panel. */
type TriggerAnchor = { x: number; y: number };

interface ListViewProps {
  sets: readonly VariableSet[];
  activeSetId: string | null;
  onSelectSet: (id: string) => void;
  /** Open the EDIT popup for an existing variable, anchored at the trigger. */
  onEditVariable: (path: string, anchor?: TriggerAnchor) => void;
  /** Open the CREATE popup, anchored at the trigger, optionally seeding the type. */
  onCreateVariable: (type?: VariableType, anchor?: TriggerAnchor) => void;
  /** Group/variable mutation handlers shared with the manager. */
  actions: UseVariableListActions;
}

/**
 * The BODY of the variables card — set selector + create + the shared
 * `VariableList`, MINUS its own header / title (the host owns the chrome).
 *
 * Edit/create open the `EditVariableModal` popup beside the panel. The list's
 * row/group triggers already compute the beside-panel anchor (via
 * `VariableList`'s `anchorBesideTrigger` call); this view forwards that anchor
 * straight through to the host. The top "New variable" button computes its own
 * anchor from its element.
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
      {/* Create — opens the popup beside the panel, anchored at this button. */}
      <div className="flex items-center px-3 py-2 shrink-0">
        <button
          type="button"
          onClick={(e) => onCreateVariable('color', anchorBesideTrigger(e.currentTarget))}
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
       *  open the beside-panel popup; the `anchor` arg the callbacks pass is
       *  forwarded straight through. The empty state's own "Add Variable" button
       *  is suppressed — the persistent "New variable" button above is the
       *  single add affordance here. */}
      <VariableList
        setId={activeSetId}
        onEditVariable={onEditVariable}
        onCreateVariable={onCreateVariable}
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
