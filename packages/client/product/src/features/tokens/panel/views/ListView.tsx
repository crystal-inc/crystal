import { TokenList } from '../../shared/components/TokenList';
import type { UseTokenListActions } from '../../shared/hooks';

interface ListViewProps {
  activeSetId: string | null;
  /**
   * The Token list's edit/create state and mutation handlers — the SAME unit
   * the advanced manager drives, so both surfaces mutate through one path.
   */
  actions: UseTokenListActions;
}

/**
 * The Tokens of the selected Set, grouped by CONCRETE Token type in registry
 * order — every registered type, empty groups included, each with its own
 * create action so a new user can discover the full catalog.
 *
 * Set selection lives in the Token Sets section above; this view only renders
 * what the selected Set holds.
 *
 * Each group's own `+` is the ONLY create route, and it is total: the catalog
 * is the registry, so every group is present in every state — an empty Set and
 * a day-zero document with no Sets at all included. That is what makes a
 * list-level, type-less "New token" row redundant rather than a safety net;
 * saving from a group with no active Set lazily creates `Global` in the same
 * workspace action.
 *
 * There is no Token reorder affordance: a Token's position is its dotted path,
 * so the tree order is derived, not stored, and "reorder where supported"
 * (spec §10.4) is supported for Token SETS — whose cascade order is real
 * state — and not for Tokens.
 */
export function ListView({ activeSetId, actions }: ListViewProps) {
  return (
    <div className='flex flex-col min-h-0'>
      <TokenList
        setId={activeSetId}
        onEditToken={actions.startEdit}
        onCreateToken={(type, at) => actions.startCreate(type, at)}
        onDeleteToken={actions.handleDeleteToken}
        onDuplicateToken={actions.handleDuplicateToken}
        onMoveToken={actions.handleMoveToken}
        onRenameGroup={actions.handleRenameGroup}
        onDuplicateGroup={actions.handleDuplicateGroup}
        onDeleteGroup={actions.handleDeleteGroup}
        groupHeaderVariant='section'
      />
    </div>
  );
}
