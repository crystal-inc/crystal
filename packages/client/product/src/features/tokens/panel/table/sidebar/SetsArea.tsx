import { Plus } from '@repo/ui-kit/icons';
import {
  useActiveTokenSet,
  useSetStatuses,
} from '@/features/editor/core/tokens';
import { TokenSetList } from '../../../shared/components/TokenSetList';
import { useCreateTokenSet, useSetStatusChange } from '../../../shared/hooks';
import { SIDEBAR_HEADING, SIDEBAR_QUIET_ROW } from './sidebarStyles';

/**
 * All sets in management, including disabled sets. Inspecting a row chooses
 * storage for authoring; it does not change the theme or filter the main List.
 * Manual status changes and catalog actions use the shared set commands.
 */
export function SetsArea({
  onShowSet,
  registerFlush,
  beforeEdit,
}: {
  readonly registerFlush?: (flush: () => Promise<boolean>) => () => void;
  readonly beforeEdit?: () => Promise<boolean>;
  readonly onShowSet: (setId: string) => void;
}) {
  const { activeSetId, selectSet } = useActiveTokenSet();
  const statuses = useSetStatuses();
  const statusChange = useSetStatusChange();
  const show = (setId: string) => {
    selectSet(setId);
    onShowSet(setId);
  };
  const createSet = useCreateTokenSet(show);

  return (
    <section aria-label='Token sets' className='flex flex-col gap-3'>
      <div className='flex h-[30px] items-center justify-between gap-3'>
        <h3 className={SIDEBAR_HEADING}>Sets</h3>
        <button
          type='button'
          aria-label='Add token set'
          className={SIDEBAR_QUIET_ROW}
          onClick={async () => {
            if (beforeEdit && !(await beforeEdit())) return;
            createSet.begin();
          }}
        >
          <Plus aria-hidden='true' size={12} strokeWidth={1.5} />
          Add set
        </button>
      </div>
      <TokenSetList
        registerFlush={registerFlush}
        beforeEdit={beforeEdit}
        appearance='tile'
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
      {statusChange.confirmDialog}
    </section>
  );
}
