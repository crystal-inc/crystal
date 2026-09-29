import { Plus } from '@repo/ui-kit/icons';
import {
  useActiveTokenSet,
  useSetStatuses,
  useTokenSetFilter,
} from '@/features/editor/core/tokens';
import { TokenSetList } from '../../../shared/components/TokenSetList';
import { useCreateTokenSet, useSetStatusChange } from '../../../shared/hooks';
import { SIDEBAR_HEADING, SIDEBAR_QUIET_ROW } from './sidebarStyles';

/**
 * The Table's Sets (spec §6): THE shared Set list — cascade order, `/`
 * folders, drag and menu reorder, rename, duplicate, delete — with the status
 * reachable by click and a quiet "New set" row.
 *
 * Showing a Set is one act with one meaning everywhere: it becomes the Set the
 * user authors into, and the List's filter narrows to it.
 */
export function SetsArea({ onShowSet }: { readonly onShowSet: () => void }) {
  const { activeSetId, selectSet } = useActiveTokenSet();
  const { setFilter } = useTokenSetFilter();
  const statuses = useSetStatuses();
  const statusChange = useSetStatusChange();
  const show = (setId: string) => {
    selectSet(setId);
    setFilter(setId);
    onShowSet();
  };
  const createSet = useCreateTokenSet(show);

  return (
    <section aria-label='Token sets' className='flex flex-col gap-0.5'>
      <h3 className={SIDEBAR_HEADING}>Sets</h3>
      <TokenSetList
        activeSetId={activeSetId}
        onRowClick={show}
        onActiveSetDeleted={(remaining) => {
          if (remaining[0]) show(remaining[0]);
        }}
        onDuplicated={show}
        create={createSet}
        control={(setId) => {
          const status = statuses.get(setId);
          if (!status) return undefined;
          return {
            kind: 'status',
            status,
            onChange: (next) => void statusChange.change(setId, next),
          };
        }}
      />
      <button
        type='button'
        aria-label='Add token set'
        className={SIDEBAR_QUIET_ROW}
        onClick={createSet.begin}
      >
        <Plus aria-hidden='true' size={12} strokeWidth={1.5} />
        New set
      </button>
      {statusChange.confirmDialog}
    </section>
  );
}
