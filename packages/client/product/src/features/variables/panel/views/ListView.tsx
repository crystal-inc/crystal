import { Plus } from '@repo/ui-kit/icons';
import type { MaterializedVariableSet, VariableId, VariableType } from '@repo/engine/variables';
import { Select } from '@repo/ui-kit/inputs/Select';
import { VariableList } from '../../shared/components/VariableList';
import { buildSetSelectTree } from '../../shared/setsTree';
import { anchorBesideTrigger } from '@/shared/overlays/modalAnchor';
import type { UseVariableListActions } from '../../shared/hooks';

/** Trigger-relative point used to anchor the edit/create modal beside the panel. */
type TriggerAnchor = { x: number; y: number };

interface ListViewProps {
  sets: readonly MaterializedVariableSet[];
  activeSetId: string | null;
  onSelectSet: (id: string) => void;
  /** Open the EDIT popup for an existing variable, anchored at the trigger. */
  onEditVariable: (
    setId: string,
    variableId: VariableId,
    path: string,
    anchor?: TriggerAnchor,
  ) => void;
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
      {/* Create — opens the popup beside the panel, anchored at this button.
       *  Disabled with no active set (a workspace with every set deleted): the
       *  modal is gated on `activeSetId`, so a live-looking button would be a
       *  silent no-op. The simple panel can't create a set — that lives in the
       *  manager (⤢). */}
      <div className="flex items-center px-3 py-2 shrink-0">
        <button
          type="button"
          disabled={activeSetId == null}
          title={
            activeSetId == null ? 'No variable set — create one in the manager (⤢)' : undefined
          }
          onClick={(e) => onCreateVariable('color', anchorBesideTrigger(e.currentTarget))}
          className="flex items-center gap-1 h-6 px-2 rounded-md text-section-label font-medium text-[var(--foreground-secondary)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors disabled:opacity-40 disabled:pointer-events-none"
        >
          <Plus size={14} />
          New variable
        </button>
      </div>

      {/* Set selector — only when there's more than one set. The custom Select
       *  renders sets as a nested tree (grouped by `/`), always on-screen. */}
      {sets.length > 1 && (
        <label className="flex items-center gap-2 px-3 py-2 border-b border-[var(--panel-separator)] shrink-0">
          <span className="text-caption text-[var(--foreground-muted)] shrink-0">Set</span>
          <Select
            value={activeSetId ?? ''}
            onChange={onSelectSet}
            options={buildSetSelectTree(sets)}
            aria-label="Set"
            className="flex-1 min-w-0"
          />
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
        groupHeaderVariant="section"
        groupBy="general"
      />
    </div>
  );
}
