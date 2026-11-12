import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import { List, Rows3 } from '@repo/ui-kit/icons';
import type { TokensPanelViewMode } from '@/features/editor/core/tokens';

/** Compact List / Table switch in the Tokens panel's first header row. */
export function TokensViewSwitch({
  view,
  onViewChange,
}: {
  readonly view: TokensPanelViewMode;
  readonly onViewChange: (view: TokensPanelViewMode) => void;
}) {
  return (
    <div role='group' aria-label='View' className='w-[60px] shrink-0'>
      <SegmentedControl<TokensPanelViewMode>
        className='h-[30px] [&>button]:!h-[30px]'
        value={view}
        onChange={onViewChange}
        options={[
          {
            value: 'list',
            tooltip: 'List',
            content: (
              <>
                <List aria-hidden='true' size={14} strokeWidth={1.5} />
                <span className='sr-only'>List</span>
              </>
            ),
          },
          {
            value: 'table',
            tooltip: 'Table',
            content: (
              <>
                <Rows3 aria-hidden='true' size={14} strokeWidth={1.5} />
                <span className='sr-only'>Table</span>
              </>
            ),
          },
        ]}
      />
    </div>
  );
}
