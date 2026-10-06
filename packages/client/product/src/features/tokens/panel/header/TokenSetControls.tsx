import type { TokenSetStatus } from '@repo/engine/tokens';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import {
  useSetStatuses,
  useTokenSetFilter,
} from '@/features/editor/core/tokens';

/** The filter's "no narrowing" value — never a Set id. */
const ALL_SETS = '__all_sets__';

const STATUS_SUFFIX: Record<TokenSetStatus, string | null> = {
  enabled: null,
  'reference-only': 'reference',
  disabled: 'disabled',
};

/** Explain why a Set's tokens will be dimmed before it is selected. */
function setLabel(name: string, status: TokenSetStatus | undefined): string {
  const suffix = status === undefined ? null : STATUS_SUFFIX[status];
  return suffix === null ? name : `${name} · ${suffix}`;
}

/** Select a participating Set below Theme; all Sets remain available in Table. */
export function TokenSetControls() {
  const statuses = useSetStatuses();
  const { filterableSets: sets, filterSetId, setFilter } = useTokenSetFilter();
  const options = [
    { value: ALL_SETS, title: 'All sets' },
    ...sets.map((set) => ({
      value: set.id,
      title: setLabel(set.name, statuses.get(set.id)),
    })),
  ];

  return (
    <div className='flex min-w-0 flex-col gap-1'>
      <span className='text-property-label text-app-label-muted'>Sets</span>
      <div role='group' aria-label='Set filter' className='w-full min-w-0'>
        <SegmentedControl
          value={filterSetId ?? ALL_SETS}
          onChange={(value) => setFilter(value === ALL_SETS ? null : value)}
          options={options.map((option) => ({
            ...option,
            content: <span className='truncate px-2'>{option.title}</span>,
          }))}
          className='overflow-x-auto! [&>button]:min-w-[96px]'
        />
      </div>
    </div>
  );
}
