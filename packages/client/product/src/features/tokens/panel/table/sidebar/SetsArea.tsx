import {
  useActiveTokenSet,
  useSetStatuses,
} from '@/features/editor/core/tokens';
import { FILE_PANEL_LIST_CLASS } from '@/shared/app-shell/filePanelRows';
import { SidebarPlusButton } from '@/shared/app-shell/sidebar/SidebarPlusButton';
import { TokenSetList } from '../../../shared/components/TokenSetList';
import { useCreateTokenSet, useSetStatusChange } from '../../../shared/hooks';
import { AreaHeading } from './AreaHeading';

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
    <section aria-label='Token sets'>
      <AreaHeading
        action={
          <SidebarPlusButton
            label='Add token set'
            onClick={async () => {
              if (beforeEdit && !(await beforeEdit())) return;
              createSet.begin();
            }}
          />
        }
      >
        Sets
      </AreaHeading>
      <div className={FILE_PANEL_LIST_CLASS}>
        <TokenSetList
          registerFlush={registerFlush}
          beforeEdit={beforeEdit}
          appearance='panel'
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
      </div>
      {statusChange.confirmDialog}
    </section>
  );
}
