import { Plus } from '@repo/ui-kit/icons';
import type { VariableId, VariableType } from '@repo/engine/variables';
import { VariableList } from '../../shared/components/VariableList';
import { anchorBesideTrigger } from '@/shared/overlays/modalAnchor';
import type { UseVariableListActions } from '../../shared/hooks';

/** Trigger-relative point used to anchor the edit/create modal beside the panel. */
type TriggerAnchor = { x: number; y: number };

interface ListViewProps {
  activeSetId: string | null;
  /** Open the EDIT popup for an existing Token, anchored at the trigger. */
  onEditVariable: (
    setId: string,
    variableId: VariableId,
    path: string,
    anchor?: TriggerAnchor,
  ) => void;
  /** Open the CREATE popup, anchored at the trigger, seeding the type. */
  onCreateVariable: (type?: VariableType, anchor?: TriggerAnchor) => void;
  /** Group/token mutation handlers shared with the manager. */
  actions: UseVariableListActions;
}

/**
 * The Tokens of the selected Set, grouped by CONCRETE Token type in registry
 * order — every registered type, empty groups included, each with its own
 * create action so a new user can discover the full catalog.
 *
 * Set selection lives in the Token Sets section above; this view only renders
 * what the selected Set holds.
 */
export function ListView({
  activeSetId,
  onEditVariable,
  onCreateVariable,
  actions,
}: ListViewProps) {
  return (
    <div className='flex flex-col min-h-0'>
      {/* Create — opens the popup beside the panel, anchored at this button.
       *  With no active Set, saving the first Token lazily creates Global in
       *  the same workspace action. */}
      <div className='flex items-center px-3 py-2 shrink-0'>
        <button
          type='button'
          onClick={(e) => onCreateVariable('color', anchorBesideTrigger(e.currentTarget))}
          className='flex items-center gap-1 h-6 px-2 rounded-md text-section-label font-medium text-[var(--foreground-secondary)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors disabled:opacity-40 disabled:pointer-events-none'
        >
          <Plus size={14} />
          New token
        </button>
      </div>

      <VariableList
        setId={activeSetId}
        onEditVariable={onEditVariable}
        onCreateVariable={onCreateVariable}
        onDeleteVariable={actions.handleDeleteVariable}
        onDuplicateVariable={actions.handleDuplicateVariable}
        onMoveVariable={actions.handleMoveVariable}
        onRenameGroup={actions.handleRenameGroup}
        onDuplicateGroup={actions.handleDuplicateGroup}
        onDeleteGroup={actions.handleDeleteGroup}
        hideEmptyStateAdd
        groupHeaderVariant='section'
      />
    </div>
  );
}
