import { Plus } from '@repo/ui-kit/icons';
import { VariableList } from '../../shared/components/VariableList';
import { DEFAULT_CREATE_TOKEN_TYPE } from '../../shared/domain/tokenTypeGroups';
import { anchorBesideTrigger } from '@/shared/overlays/modalAnchor';
import type { UseVariableListActions } from '../../shared/hooks';

interface ListViewProps {
  activeSetId: string | null;
  /**
   * The Token list's edit/create state and mutation handlers — the SAME unit
   * the advanced manager drives, so both surfaces mutate through one path.
   */
  actions: UseVariableListActions;
}

/**
 * The Tokens of the selected Set, grouped by CONCRETE Token type in registry
 * order — every registered type, empty groups included, each with its own
 * create action so a new user can discover the full catalog.
 *
 * Set selection lives in the Token Sets section above; this view only renders
 * what the selected Set holds.
 *
 * There is no Token reorder affordance: a Token's position is its dotted path,
 * so the tree order is derived, not stored, and "reorder where supported"
 * (spec §10.4) is supported for Token SETS — whose cascade order is real
 * state — and not for Tokens.
 */
export function ListView({ activeSetId, actions }: ListViewProps) {
  return (
    <div className='flex flex-col min-h-0'>
      {/* Create — opens the popup beside the panel, anchored at this button.
       *  With no active Set, saving the first Token lazily creates Global in
       *  the same workspace action. */}
      <div className='flex items-center px-3 py-2 shrink-0'>
        <button
          type='button'
          onClick={(e) =>
            actions.startCreate(
              DEFAULT_CREATE_TOKEN_TYPE,
              anchorBesideTrigger(e.currentTarget),
            )
          }
          className='flex items-center gap-1 h-6 px-2 rounded-md text-section-label font-medium text-[var(--foreground-secondary)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors disabled:opacity-40 disabled:pointer-events-none'
        >
          <Plus size={14} />
          New token
        </button>
      </div>

      <VariableList
        setId={activeSetId}
        onEditVariable={actions.startEdit}
        onCreateVariable={(type, at) => actions.startCreate(type, at)}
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
